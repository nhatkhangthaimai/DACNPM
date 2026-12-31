from typing import Optional
from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy.orm import selectinload

from app.ai.pipeline import calculate_hybrid_match
from app.api.v1.endpoints.jobs import _build_job_response, extract_job_skills
from app.core.database import get_db
from app.core.security import get_current_user_payload
from app.models.entities import CV, CandidateProfile, Job, JobSkill, JobStatus, MatchResult
from app.schemas.all_schemas import MatchRequest, MatchScoreBreakdown

router = APIRouter()


@router.post("/calculate", response_model=MatchScoreBreakdown)
async def calculate_match(data: MatchRequest, db: AsyncSession = Depends(get_db)):
    """
    Calculate Hybrid Job Matching Score.
    Pre-conditions:
    1. CV must exist in DB.
    2. CV extraction must be completed (NOT failed or extraction_failed).
    3. Extracted data must pass minimal validity checks (no %PDF-1.4 or raw PDF syntax).
    4. Target Job must exist and have valid criteria.
    """
    cv_res = await db.execute(select(CV).where(CV.id == data.cv_id))
    cv = cv_res.scalars().first()
    if not cv:
        raise HTTPException(status_code=404, detail="Không tìm thấy CV.")

    if cv.extraction_status in ["failed", "extraction_failed"]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "status": "blocked",
                "error_code": "CV_EXTRACTION_INVALID",
                "message": "Không thể tính điểm do dữ liệu CV chưa được trích xuất chính xác hoặc tệp CV bị lỗi.",
                "match_score": None
            }
        )

    if cv.extraction_status != "completed" or not cv.parsed_data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "status": "blocked",
                "error_code": "CV_NOT_PROCESSED",
                "message": "CV chưa được xử lý hoàn tất. Vui lòng chờ quá trình trích xuất hoàn tất.",
                "match_score": None
            }
        )

    cv_data = cv.parsed_data or {}
    full_name = cv_data.get("full_name") or ""
    if "%PDF" in full_name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "status": "blocked",
                "error_code": "CV_EXTRACTION_CORRUPTED",
                "message": "Dữ liệu CV chứa thông tin hỏng (%PDF-1.4). Vui lòng tải lại CV hợp lệ.",
                "match_score": None
            }
        )

    job_res = await db.execute(
        select(Job)
        .options(selectinload(Job.job_skills).selectinload(JobSkill.skill))
        .where(Job.id == data.job_id)
    )
    job = job_res.scalars().first()
    if not job:
        raise HTTPException(status_code=404, detail="Không tìm thấy tin tuyển dụng.")

    # Prefer structured JobSkill DB relations; fallback to multi-industry skill extractor
    req_skills = []
    pref_skills = []
    skill_weights = {}
    if job.job_skills:
        for js in job.job_skills:
            if js.skill:
                skill_weights[js.skill.normalized_name] = float(js.importance_weight or 1.0)
                if js.is_required:
                    req_skills.append(js.skill.name)
                else:
                    pref_skills.append(js.skill.name)

    if not req_skills and not pref_skills:
        req_skills, pref_skills = extract_job_skills(job.title, job.requirements, job.description)

    cv_payload = dict(cv_data)
    if cv.embedding is not None:
        cv_payload["embedding"] = list(cv.embedding)

    job_data = {
        "title": job.title,
        "description": job.description,
        "requirements": job.requirements,
        "experience_level": job.experience_level,
        "required_skills": req_skills,
        "preferred_skills": pref_skills,
        "skill_weights": skill_weights,
        "embedding": list(job.embedding) if job.embedding is not None else None,
    }

    result = calculate_hybrid_match(cv_payload, job_data)

    existing_match_res = await db.execute(
        select(MatchResult).where(MatchResult.job_id == job.id, MatchResult.cv_id == cv.id)
    )
    match_record = existing_match_res.scalars().first()

    if not match_record:
        match_record = MatchResult(
            job_id=job.id,
            cv_id=cv.id,
            overall_score=result["overall_score"],
            hard_skills_score=result["hard_skills_score"],
            semantic_score=result["semantic_score"],
            experience_score=result["experience_score"],
            matched_skills=result["matched_skills"],
            missing_required_skills=result["missing_required_skills"],
            missing_preferred_skills=result["missing_preferred_skills"],
            ai_explanation=result["ai_explanation"],
            recommendations=result["recommendations"],
        )
        db.add(match_record)
    else:
        match_record.overall_score = result["overall_score"]
        match_record.hard_skills_score = result["hard_skills_score"]
        match_record.semantic_score = result["semantic_score"]
        match_record.experience_score = result["experience_score"]
        match_record.matched_skills = result["matched_skills"]
        match_record.missing_required_skills = result["missing_required_skills"]
        match_record.missing_preferred_skills = result["missing_preferred_skills"]
        match_record.ai_explanation = result["ai_explanation"]
        match_record.recommendations = result["recommendations"]

    await db.commit()

    return MatchScoreBreakdown(**result)


@router.get("/result", response_model=MatchScoreBreakdown)
async def get_match_result(
    job_id: str,
    cv_id: str,
    db: AsyncSession = Depends(get_db)
):
    """Retrieve stored MatchResult from DB cache without re-invoking calculation."""
    res = await db.execute(
        select(MatchResult).where(MatchResult.job_id == job_id, MatchResult.cv_id == cv_id)
    )
    m = res.scalars().first()
    if not m:
        raise HTTPException(status_code=404, detail="Chưa có kết quả so khớp được lưu.")

    return MatchScoreBreakdown(
        overall_score=m.overall_score,
        hard_skills_score=m.hard_skills_score,
        semantic_score=m.semantic_score,
        experience_score=m.experience_score,
        matched_skills=m.matched_skills or [],
        missing_required_skills=m.missing_required_skills or [],
        missing_preferred_skills=m.missing_preferred_skills or [],
        ai_explanation=m.ai_explanation or "",
        recommendations=m.recommendations or []
    )


@router.get("/results")
async def get_all_cv_match_results(
    cv_id: str,
    db: AsyncSession = Depends(get_db)
):
    """Retrieve all stored match results for a given CV to rank jobs instantly."""
    res = await db.execute(
        select(MatchResult).where(MatchResult.cv_id == cv_id)
    )
    records = res.scalars().all()
    return [
        {
            "job_id": r.job_id,
            "cv_id": r.cv_id,
            "overall_score": r.overall_score,
            "hard_skills_score": r.hard_skills_score,
            "semantic_score": r.semantic_score,
            "experience_score": r.experience_score,
            "matched_skills": r.matched_skills or [],
            "missing_required_skills": r.missing_required_skills or [],
            "missing_preferred_skills": r.missing_preferred_skills or [],
            "ai_explanation": r.ai_explanation or "",
            "recommendations": r.recommendations or [],
        }
        for r in records
    ]


@router.get("/recommended-jobs")
async def get_recommended_jobs_for_cv(
    cv_id: Optional[str] = None,
    limit: int = Query(6, ge=1, le=20),
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Proactive AI Auto-Match: rank published jobs for the user's primary (or specified) CV."""
    cv = None
    if cv_id:
        cv = (await db.execute(select(CV).where(CV.id == cv_id))).scalars().first()
    elif auth_payload and auth_payload.get("sub"):
        user_id = auth_payload["sub"]
        prof = (await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user_id))).scalars().first()
        if prof:
            cv_res = await db.execute(
                select(CV)
                .where(CV.candidate_id == prof.id, CV.extraction_status == "completed")
                .order_by(CV.is_primary.desc(), CV.created_at.desc())
                .limit(1)
            )
            cv = cv_res.scalars().first()

    if not cv or cv.extraction_status != "completed" or not cv.parsed_data:
        return []

    cv_payload = dict(cv.parsed_data)
    if cv.embedding is not None:
        cv_payload["embedding"] = list(cv.embedding)

    jobs_res = await db.execute(
        select(Job)
        .options(selectinload(Job.company), selectinload(Job.job_skills).selectinload(JobSkill.skill))
        .where(Job.status == JobStatus.PUBLISHED)
        .limit(80)
    )
    jobs = jobs_res.scalars().all()

    scored_items = []
    for job in jobs:
        req_skills, pref_skills, skill_weights = [], [], {}
        if job.job_skills:
            for js in job.job_skills:
                if js.skill:
                    skill_weights[js.skill.normalized_name] = float(js.importance_weight or 1.0)
                    (req_skills if js.is_required else pref_skills).append(js.skill.name)
        if not req_skills and not pref_skills:
            req_skills, pref_skills = extract_job_skills(job.title, job.requirements, job.description)

        match_out = calculate_hybrid_match(
            cv_payload,
            {
                "title": job.title,
                "description": job.description,
                "requirements": job.requirements,
                "experience_level": job.experience_level,
                "required_skills": req_skills,
                "preferred_skills": pref_skills,
                "skill_weights": skill_weights,
                "embedding": list(job.embedding) if job.embedding is not None else None,
            },
        )
        scored_items.append(
            {
                "job": _build_job_response(job),
                "overall_score": match_out["overall_score"],
                "matched_skills": match_out["matched_skills"][:6],
                "missing_required_skills": match_out["missing_required_skills"][:4],
                "ai_explanation": match_out["ai_explanation"],
            }
        )

    scored_items.sort(key=lambda x: x["overall_score"], reverse=True)
    return scored_items[:limit]


@router.post("/mock-interview/evaluate")
async def evaluate_mock_interview(
    payload: dict = Body(...),
    db: AsyncSession = Depends(get_db),
):
    """AI Mock Interview: evaluate candidate's answer with STAR-method scoring & sample answer."""
    from app.ai.copilot import evaluate_mock_interview_answer

    job_title = str(payload.get("job_title") or "Vị trí ứng tuyển").strip()
    question = str(payload.get("question") or "").strip()
    answer = str(payload.get("answer") or "").strip()
    cv_id = payload.get("cv_id")

    if not question or len(answer) < 5:
        raise HTTPException(status_code=400, detail="Vui lòng nhập đầy đủ câu hỏi và câu trả lời.")

    cv_skills = list(payload.get("cv_skills") or [])
    if cv_id and not cv_skills:
        cv = (await db.execute(select(CV).where(CV.id == cv_id))).scalars().first()
        if cv and isinstance(cv.parsed_data, dict):
            cv_skills = cv.parsed_data.get("hard_skills") or []

    return await evaluate_mock_interview_answer(job_title, question, answer, cv_skills)
