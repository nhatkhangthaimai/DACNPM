from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy.orm import selectinload

from app.ai.pipeline import calculate_hybrid_match
from app.api.v1.endpoints.jobs import extract_job_skills
from app.core.database import get_db
from app.models.entities import CV, Job, JobSkill, MatchResult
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
