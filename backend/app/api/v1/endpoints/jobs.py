import re
import time
from functools import lru_cache
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy.orm import selectinload

from app.ai.copilot import draft_job_description_with_ai
from app.ai.pipeline import COMMON_MULTI_INDUSTRY_SKILLS, compute_cosine_similarity, generate_embedding, normalize_skill
from app.ai.url_extractor import query_and_extract_job_from_url
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.scam_detector import analyze_job_scam_risk
from app.core.security import get_current_user_payload
from app.models.entities import Company, CompanyMember, Job, JobAlert, JobReport, JobSkill, JobStatus, MatchResult, SavedJob, Skill
from app.schemas.all_schemas import (
    GenericMessageResponse,
    JobAIDraftRequest,
    JobAIDraftResponse,
    JobCreate,
    JobResponse,
    JobUpdate,
    UrlQueryRequest,
    UrlQueryResponse,
)

# Pre-compile regexes once for high-throughput job listing
_COMPILED_SKILLS = [
    (s, s.lower(), re.compile(r'(?:\b|\s|^)' + re.escape(s.lower()) + r'(?:\b|\s|$|[,\.\:\;\(\)])'))
    for s in COMMON_MULTI_INDUSTRY_SKILLS
]


@lru_cache(maxsize=1000)
def extract_job_skills(title: str, requirements: str, description: str):
    """Fallback skill extractor across multiple industries with precompiled regexes & LRU cache."""
    text = f"{title or ''} {requirements or ''} {description or ''}"
    reqs = []
    prefs = []
    text_lower = text.lower()
    has_uu_tien = "ưu tiên" in text_lower
    split_uu_tien = text_lower.split("ưu tiên")[-1] if has_uu_tien else ""

    for s, s_low, pat in _COMPILED_SKILLS:
        if pat.search(text_lower):
            if has_uu_tien and s_low in split_uu_tien:
                prefs.append(s)
            else:
                reqs.append(s)
    reqs = list(dict.fromkeys(reqs))
    prefs = [p for p in dict.fromkeys(prefs) if p not in reqs]
    return reqs or ["Chuyên môn"], prefs


# In-memory short-lived cache for GET /jobs responses (TTL: 30s)
_JOBS_CACHE: Dict[str, Any] = {}
_JOBS_CACHE_TIMESTAMP = 0.0
_JOBS_CACHE_TTL = 30.0  # seconds


def invalidate_jobs_cache():
    global _JOBS_CACHE, _JOBS_CACHE_TIMESTAMP
    _JOBS_CACHE.clear()
    _JOBS_CACHE_TIMESTAMP = 0.0


def _build_job_response(
    job: Job,
    override_required: Optional[List[str]] = None,
    override_preferred: Optional[List[str]] = None,
) -> JobResponse:
    """Serialize a Job ORM instance into JobResponse consistently."""
    if override_required is not None or override_preferred is not None:
        r_skills = override_required or []
        p_skills = override_preferred or []
    else:
        r_skills = []
        p_skills = []
        if job.job_skills:
            for js in job.job_skills:
                if js.skill:
                    if js.is_required:
                        r_skills.append(js.skill.name)
                    else:
                        p_skills.append(js.skill.name)
        if not r_skills and not p_skills:
            r_skills, p_skills = extract_job_skills(job.title, job.requirements, job.description)

    return JobResponse(
        id=job.id,
        company_id=job.company_id,
        company_name=job.company.name if job.company else "Đối tác",
        company_logo=job.company.logo_url if job.company else None,
        title=job.title,
        description=job.description,
        requirements=job.requirements,
        benefits=job.benefits,
        job_type=job.job_type,
        location=job.location,
        salary_min=job.salary_min,
        salary_max=job.salary_max,
        currency=job.currency,
        experience_level=job.experience_level,
        status=job.status,
        required_skills=r_skills,
        preferred_skills=p_skills,
        created_at=job.created_at,
    )


async def _upsert_job_skills(
    db: AsyncSession,
    job_id: str,
    required_skills: List[str],
    preferred_skills: List[str],
) -> None:
    """Sync JobSkill associations for a job, normalizing skill names against dictionary."""
    for is_req, weight, skill_list in [
        (True, 1.0, required_skills or []),
        (False, 0.5, preferred_skills or []),
    ]:
        for skill_name in skill_list:
            clean_name = skill_name.strip()
            if not clean_name:
                continue
            norm = normalize_skill(clean_name)
            s_res = await db.execute(select(Skill).where(Skill.normalized_name == norm))
            skill_obj = s_res.scalars().first()
            if not skill_obj:
                # Also check case-insensitive exact name to avoid unique constraint violation
                by_name = await db.execute(select(Skill).where(Skill.name == clean_name))
                skill_obj = by_name.scalars().first()
            if not skill_obj:
                skill_obj = Skill(name=clean_name, normalized_name=norm or clean_name.lower(), category="hard")
                db.add(skill_obj)
                await db.flush()
            db.add(JobSkill(job_id=job_id, skill_id=skill_obj.id, is_required=is_req, importance_weight=weight))


router = APIRouter()


@router.get("", response_model=List[JobResponse])
async def get_jobs(
    search: Optional[str] = None,
    location: Optional[str] = None,
    job_type: Optional[str] = None,
    experience_level: Optional[str] = None,
    status_filter: Optional[str] = Query(None, alias="status"),
    company_id: Optional[str] = None,
    industry: Optional[str] = None,
    min_salary: Optional[int] = None,
    max_salary: Optional[int] = None,
    sort_by: Optional[str] = None,
    limit: int = Query(100, ge=1, le=200),
    skip: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db)
):
    global _JOBS_CACHE, _JOBS_CACHE_TIMESTAMP
    now = time.time()
    cache_key = f"{search}_{location}_{job_type}_{experience_level}_{status_filter}_{company_id}_{industry}_{min_salary}_{max_salary}_{sort_by}_{limit}_{skip}"

    if now - _JOBS_CACHE_TIMESTAMP < _JOBS_CACHE_TTL and cache_key in _JOBS_CACHE:
        return _JOBS_CACHE[cache_key]

    query = select(Job).options(
        selectinload(Job.company),
        selectinload(Job.job_skills).selectinload(JobSkill.skill)
    )

    if status_filter and status_filter != "all":
        query = query.where(Job.status == status_filter)
    elif not status_filter:
        query = query.where(Job.status == JobStatus.PUBLISHED)

    if company_id:
        query = query.where(Job.company_id == company_id)

    if location and location != "all":
        query = query.where(Job.location.ilike(f"%{location}%"))

    if job_type and job_type != "all":
        query = query.where(Job.job_type == job_type)

    if experience_level and experience_level != "all":
        query = query.where(Job.experience_level == experience_level)

    if min_salary is not None:
        query = query.where(Job.salary_max >= min_salary)

    if max_salary is not None:
        query = query.where(Job.salary_min <= max_salary)

    if industry and industry != "all":
        query = query.join(Job.company).where(Company.industry.ilike(f"%{industry}%"))

    if search:
        search_pattern = f"%{search}%"
        query = query.where(
            Job.title.ilike(search_pattern) |
            Job.description.ilike(search_pattern) |
            Job.requirements.ilike(search_pattern)
        )

    if sort_by == "salary_desc":
        query = query.order_by(Job.salary_max.desc().nullslast(), Job.created_at.desc())
    elif sort_by == "salary_asc":
        query = query.order_by(Job.salary_min.asc().nullslast(), Job.created_at.desc())
    elif sort_by == "title":
        query = query.order_by(Job.title.asc())
    else:
        query = query.order_by(Job.created_at.desc())

    query = query.offset(skip).limit(limit)
    result = await db.execute(query)
    jobs = result.scalars().all()

    # Self-heal if unfiltered published job list is nearly empty (e.g. cold boot before background crawl finishes)
    is_unfiltered = not any([search, location and location != "all", job_type and job_type != "all", experience_level and experience_level != "all", company_id, industry and industry != "all", min_salary, max_salary])
    if is_unfiltered and skip == 0 and len(jobs) < 5:
        try:
            from app.ai.real_job_crawler import crawl_and_import_real_jobs
            stats = await crawl_and_import_real_jobs(db)
            if stats.get("imported", 0) > 0:
                invalidate_jobs_cache()
                result = await db.execute(query)
                jobs = result.scalars().all()
        except Exception as crawl_err:
            print(f"[Jobs Auto-Heal Notice]: {crawl_err}")

    response = [_build_job_response(j) for j in jobs]

    if now - _JOBS_CACHE_TIMESTAMP >= _JOBS_CACHE_TTL:
        _JOBS_CACHE.clear()
        _JOBS_CACHE_TIMESTAMP = now
    _JOBS_CACHE[cache_key] = response
    return response


@router.post("/sync-real-jobs", tags=["Jobs"])
@router.post("/seed-multi-industry", tags=["Jobs"])
@router.get("/seed-multi-industry", tags=["Jobs"])
async def trigger_sync_real_jobs(db: AsyncSession = Depends(get_db)):
    """
    Purge legacy sample/seed JDs and crawl real multi-industry JDs from public recruitment websites.
    """
    from app.ai.real_job_crawler import crawl_and_import_real_jobs
    stats = await crawl_and_import_real_jobs(db)
    invalidate_jobs_cache()

    count_res = await db.execute(select(Job))
    total_jobs = len(count_res.scalars().all())

    return {
        "status": "success",
        "message": f"Đã xóa {stats['purged_samples']} JD mẫu và đồng bộ {stats['imported']} JD thực tế đa ngành nghề từ Web.",
        "stats": stats,
        "total_jobs_in_db": total_jobs
    }


@router.get("/semantic-search", response_model=List[JobResponse])
async def semantic_search_jobs(
    q: str = Query(..., min_length=2),
    limit: int = Query(15, ge=1, le=50),
    db: AsyncSession = Depends(get_db),
):
    """Natural-language vector semantic job search using PostgreSQL pgvector (<=>) + keyword boost."""
    import asyncio
    import app.models.entities as entities_mod
    from app.ai.pipeline import compute_dense_cosine_similarity

    query_vec = await asyncio.to_thread(generate_embedding, q, False, "retrieval_query")
    if not query_vec:
        query_vec = generate_embedding(q, fast=True)

    base_query = (
        select(Job)
        .options(selectinload(Job.company), selectinload(Job.job_skills).selectinload(JobSkill.skill))
        .where(Job.status == JobStatus.PUBLISHED)
    )
    if entities_mod.PGVECTOR_EXT_AVAILABLE and query_vec:
        try:
            base_query = base_query.order_by(Job.embedding.cosine_distance(query_vec).nullslast()).limit(60)
        except Exception:
            pass

    res = await db.execute(base_query)
    jobs = res.scalars().all()
    q_tokens = {t.strip().lower() for t in re.split(r"\s+", q) if len(t.strip()) >= 2}

    scored = []
    for j in jobs:
        job_vec = list(j.embedding) if j.embedding is not None else generate_embedding(f"{j.title} {j.description}", fast=True)
        vec_sim = compute_dense_cosine_similarity(query_vec, job_vec) or 0.0
        text_sim = compute_cosine_similarity(q, f"{j.title} {j.description}")
        hay = f"{j.title} {j.description} {j.location}".lower()
        overlap = sum(1 for tok in q_tokens if tok in hay)
        # Stage 2 Reranker: combine dense vector similarity + exact title phrase boost + token coverage
        title_boost = 0.20 if q.strip().lower() in j.title.lower() else 0.0
        score = vec_sim * 0.50 + text_sim * 0.20 + min(0.15, overlap * 0.05) + title_boost
        scored.append((score, j))

    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [_build_job_response(j) for _, j in scored[:limit]]


@router.get("/saved", response_model=List[JobResponse])
async def list_saved_jobs(
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """List jobs bookmarked by the current authenticated user."""
    if not auth_payload or not auth_payload.get("sub"):
        return []
    user_id = auth_payload["sub"]
    res = await db.execute(
        select(Job)
        .join(SavedJob, SavedJob.job_id == Job.id)
        .options(selectinload(Job.company), selectinload(Job.job_skills).selectinload(JobSkill.skill))
        .where(SavedJob.user_id == user_id)
        .order_by(SavedJob.created_at.desc())
    )
    return [_build_job_response(j) for j in res.scalars().all()]


@router.post("/{job_id}/save")
async def toggle_save_job(
    job_id: str,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Toggle bookmark/save status for a job."""
    if not auth_payload or not auth_payload.get("sub"):
        raise HTTPException(status_code=401, detail="Vui lòng đăng nhập để lưu việc làm.")
    user_id = auth_payload["sub"]

    job_exists = (await db.execute(select(Job.id).where(Job.id == job_id))).scalar_one_or_none()
    if not job_exists:
        raise HTTPException(status_code=404, detail="Không tìm thấy tin tuyển dụng.")

    existing = (await db.execute(
        select(SavedJob).where(SavedJob.user_id == user_id, SavedJob.job_id == job_id)
    )).scalars().first()

    if existing:
        await db.delete(existing)
        await db.commit()
        return {"saved": False, "job_id": job_id, "message": "Đã bỏ lưu việc làm."}

    db.add(SavedJob(user_id=user_id, job_id=job_id))
    await db.commit()
    return {"saved": True, "job_id": job_id, "message": "Đã lưu việc làm vào danh sách yêu thích."}


@router.get("/alerts")
async def list_job_alerts(
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """List saved job alerts for the current authenticated user."""
    if not auth_payload or not auth_payload.get("sub"):
        return []
    res = await db.execute(
        select(JobAlert).where(JobAlert.user_id == auth_payload["sub"]).order_by(JobAlert.created_at.desc())
    )
    return [
        {
            "id": a.id,
            "email": a.email,
            "keywords": a.keywords,
            "location": a.location,
            "min_match_score": a.min_match_score,
            "is_active": a.is_active,
            "created_at": a.created_at,
        }
        for a in res.scalars().all()
    ]


@router.post("/alerts")
async def create_job_alert(
    payload: Dict[str, Any],
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Subscribe to Job Alerts by keywords & location."""
    if not auth_payload or not auth_payload.get("sub"):
        raise HTTPException(status_code=401, detail="Vui lòng đăng nhập để đăng ký thông báo việc làm.")

    keywords = str(payload.get("keywords") or "").strip()
    if not keywords:
        raise HTTPException(status_code=400, detail="Vui lòng nhập từ khóa công việc muốn theo dõi.")

    from app.models.entities import User
    user_obj = (await db.execute(select(User).where(User.id == auth_payload["sub"]))).scalars().first()
    email = str(payload.get("email") or (user_obj.email if user_obj else "")).strip()
    if not email:
        raise HTTPException(status_code=400, detail="Vui lòng nhập email nhận thông báo.")

    alert = JobAlert(
        user_id=auth_payload["sub"],
        email=email[:255],
        keywords=keywords[:255],
        location=str(payload.get("location") or "all")[:120],
        min_match_score=int(payload.get("min_match_score") or 75),
        is_active=True,
    )
    db.add(alert)
    await db.commit()
    await db.refresh(alert)
    return {
        "id": alert.id,
        "email": alert.email,
        "keywords": alert.keywords,
        "location": alert.location,
        "min_match_score": alert.min_match_score,
        "message": f"Đã đăng ký nhận thông báo việc làm cho '{alert.keywords}'.",
    }


@router.get("/{job_id}", response_model=JobResponse)
async def get_job_detail(job_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(Job).options(
            selectinload(Job.company),
            selectinload(Job.job_skills).selectinload(JobSkill.skill)
        ).where(Job.id == job_id)
    )
    job = result.scalars().first()
    if not job:
        raise HTTPException(status_code=404, detail="Không tìm thấy tin tuyển dụng.")
    return _build_job_response(job)


@router.post("/{job_id}/report", response_model=GenericMessageResponse)
async def report_job(
    job_id: str,
    report_data: Dict[str, Any],
    request: Request,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload)
):
    """Submits a trust & safety report for a suspicious or fraudulent job posting."""
    res = await db.execute(select(Job).where(Job.id == job_id))
    job = res.scalars().first()
    if not job:
        raise HTTPException(status_code=404, detail="Không tìm thấy tin tuyển dụng.")

    reporter_id = auth_payload.get("sub") if auth_payload else None
    reason = report_data.get("reason", "scam")
    details = report_data.get("details", "")

    report = JobReport(
        job_id=job_id,
        reporter_id=reporter_id,
        reason=reason,
        details=details,
        status="pending"
    )
    db.add(report)

    await log_audit_event(
        db,
        action="job.reported_suspicious",
        user_id=reporter_id,
        target_type="job",
        target_id=job_id,
        details={"reason": reason, "details": details[:200]},
        request=request
    )
    await db.commit()

    return GenericMessageResponse(
        message="Báo cáo của bạn đã được ghi nhận. Quản trị viên sẽ kiểm tra và xử lý theo quy định.",
        status="success"
    )


@router.post("", response_model=JobResponse)
async def create_job(
    data: JobCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[dict] = Depends(get_current_user_payload)
):
    if current_user and current_user.get("role") not in ("recruiter", "admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Nhà tuyển dụng hoặc Quản trị viên mới có quyền đăng tin tuyển dụng."
        )

    target_company_id = data.company_id
    creator_id = current_user.get("sub") if current_user else None

    if not target_company_id and creator_id:
        mem_res = await db.execute(
            select(CompanyMember).where(CompanyMember.user_id == creator_id)
        )
        membership = mem_res.scalars().first()
        if membership:
            target_company_id = membership.company_id

    if not target_company_id:
        res = await db.execute(select(Company))
        company = res.scalars().first()
        if not company:
            company = Company(name="NovaTech Solutions", slug="novatech-solutions", status="approved")
            db.add(company)
            await db.flush()
        target_company_id = company.id
    else:
        comp_res = await db.execute(select(Company).where(Company.id == target_company_id))
        company = comp_res.scalars().first()
        if not company:
            raise HTTPException(status_code=400, detail="Doanh nghiệp không tồn tại.")

    scam_eval = analyze_job_scam_risk(data.title, data.description, data.requirements)
    initial_status = JobStatus.PUBLISHED
    quarantine_reason = None
    if scam_eval["is_suspicious"]:
        initial_status = JobStatus.PENDING_APPROVAL
        quarantine_reason = f"Tự động giữ duyệt: {', '.join(scam_eval['detected_signals'])}"

    job = Job(
        company_id=target_company_id,
        creator_id=creator_id,
        title=data.title,
        description=data.description,
        requirements=data.requirements,
        benefits=data.benefits,
        job_type=data.job_type,
        location=data.location,
        salary_min=data.salary_min,
        salary_max=data.salary_max,
        currency=data.currency,
        experience_level=data.experience_level,
        status=initial_status,
        rejection_reason=quarantine_reason,
    )
    db.add(job)
    await db.flush()

    await log_audit_event(
        db,
        action="job.created",
        user_id=creator_id,
        target_type="job",
        target_id=job.id,
        details={"status": initial_status, "scam_risk": scam_eval["risk_score"]},
        request=request
    )

    await _upsert_job_skills(db, job.id, data.required_skills, data.preferred_skills)

    await db.commit()
    invalidate_jobs_cache()
    await db.refresh(job)

    job.company = company
    return _build_job_response(
        job,
        override_required=data.required_skills,
        override_preferred=data.preferred_skills,
    )


@router.put("/{job_id}", response_model=JobResponse)
async def update_job(
    job_id: str,
    data: JobUpdate,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload)
):
    if auth_payload and auth_payload.get("role") not in ("recruiter", "admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền chỉnh sửa tin tuyển dụng."
        )

    result = await db.execute(
        select(Job).options(
            selectinload(Job.company),
            selectinload(Job.job_skills).selectinload(JobSkill.skill)
        ).where(Job.id == job_id)
    )
    job = result.scalars().first()
    if not job:
        raise HTTPException(status_code=404, detail="Không tìm thấy tin tuyển dụng.")

    # Verify company ownership when a recruiter updates a job
    if auth_payload and auth_payload.get("role") == "recruiter":
        mem_res = await db.execute(
            select(CompanyMember).where(
                CompanyMember.user_id == auth_payload["sub"],
                CompanyMember.company_id == job.company_id,
            )
        )
        if not mem_res.scalars().first() and job.creator_id and job.creator_id != auth_payload["sub"]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bạn chỉ có quyền chỉnh sửa tin tuyển dụng thuộc doanh nghiệp của mình."
            )

    content_changed = any([
        data.title is not None,
        data.description is not None,
        data.requirements is not None,
        data.required_skills is not None,
        data.preferred_skills is not None,
    ])

    if data.title is not None:
        job.title = data.title
    if data.description is not None:
        job.description = data.description
    if data.requirements is not None:
        job.requirements = data.requirements
    if data.benefits is not None:
        job.benefits = data.benefits
    if data.job_type is not None:
        job.job_type = data.job_type
    if data.location is not None:
        job.location = data.location
    if data.salary_min is not None:
        job.salary_min = data.salary_min
    if data.salary_max is not None:
        job.salary_max = data.salary_max
    if data.experience_level is not None:
        job.experience_level = data.experience_level
    if data.status is not None:
        job.status = data.status
        if data.status == JobStatus.PUBLISHED:
            job.rejection_reason = None

    # Re-run scam detection if job text changed by non-admin
    if any([data.title is not None, data.description is not None, data.requirements is not None]):
        scam_eval = analyze_job_scam_risk(job.title, job.description, job.requirements)
        if scam_eval["is_suspicious"] and (not auth_payload or auth_payload.get("role") != "admin"):
            job.status = JobStatus.PENDING_APPROVAL
            job.rejection_reason = f"Tự động giữ duyệt: {', '.join(scam_eval['detected_signals'])}"

    # Sync JobSkill rows if updated
    override_req = None
    override_pref = None
    if data.required_skills is not None or data.preferred_skills is not None:
        existing_req = [js.skill.name for js in (job.job_skills or []) if js.skill and js.is_required]
        existing_pref = [js.skill.name for js in (job.job_skills or []) if js.skill and not js.is_required]
        new_req = data.required_skills if data.required_skills is not None else existing_req
        new_pref = data.preferred_skills if data.preferred_skills is not None else existing_pref
        override_req = new_req
        override_pref = new_pref
        await db.execute(delete(JobSkill).where(JobSkill.job_id == job.id))
        await _upsert_job_skills(db, job.id, new_req, new_pref)

    # Invalidate cached match results when job requirements/content change
    if content_changed:
        await db.execute(delete(MatchResult).where(MatchResult.job_id == job.id))

    await db.commit()
    invalidate_jobs_cache()

    refreshed = (await db.execute(
        select(Job)
        .options(
            selectinload(Job.company),
            selectinload(Job.job_skills).selectinload(JobSkill.skill)
        )
        .execution_options(populate_existing=True)
        .where(Job.id == job_id)
    )).scalars().first()
    return _build_job_response(
        refreshed or job,
        override_required=override_req,
        override_preferred=override_pref,
    )


@router.post("/extract-from-url", response_model=UrlQueryResponse)
async def extract_job_from_url(
    data: UrlQueryRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Recruiter tool: fetch a real-world webpage URL and extract structured job details."""
    if auth_payload and auth_payload.get("role") not in ("recruiter", "admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Nhà tuyển dụng hoặc Quản trị viên mới có quyền sử dụng công cụ truy vấn URL.",
        )

    try:
        extracted = await query_and_extract_job_from_url(data.url)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    await log_audit_event(
        db,
        action="job.url_queried",
        user_id=auth_payload.get("sub") if auth_payload else None,
        target_type="url",
        target_id=extracted.get("source_url", "")[:100],
        details={"method": extracted.get("extraction_method")},
        request=request,
    )
    await db.commit()
    return UrlQueryResponse(**extracted)


@router.post("/ai-draft", response_model=JobAIDraftResponse)
async def ai_draft_job(
    data: JobAIDraftRequest,
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Recruiter Copilot: Auto-generate JD description, requirements, benefits, and skills."""
    if auth_payload and auth_payload.get("role") not in ("recruiter", "admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Nhà tuyển dụng hoặc Quản trị viên mới có quyền dùng trợ lý soạn JD.",
        )
    if not data.title.strip():
        raise HTTPException(status_code=400, detail="Vui lòng nhập tiêu đề vị trí trước.")

    draft = await draft_job_description_with_ai(
        title=data.title,
        industry=data.industry,
        experience_level=data.experience_level,
        keywords=data.keywords,
    )
    return JobAIDraftResponse(**draft)
