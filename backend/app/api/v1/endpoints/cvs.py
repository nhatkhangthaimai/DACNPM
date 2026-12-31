import hashlib
import hmac
import os
import re
import time
import uuid
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import delete, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.ai.copilot import review_cv_with_ai
from app.ai.pipeline import (
    extract_text_from_cv,
    gemini_extract_structured_cv,
    generate_embedding,
    process_and_save_image,
    validate_cv_file,
)
from app.core.audit import log_audit_event
from app.core.config import settings
from app.core.database import get_db
from app.core.security import get_current_user_payload
from app.core.storage import get_storage_service
from app.models.entities import CV, CandidateProfile, Company, Job, JobSkill, MatchResult, User
from app.schemas.all_schemas import CVAIReviewRequest, CVAIReviewResponse, CVExtractedData, CVResponse
from sqlalchemy.orm import selectinload

router = APIRouter()


def _to_cv_response(cv: CV) -> CVResponse:
    """Serialize a CV ORM instance into a CVResponse schema safely."""
    parsed_obj = None
    if cv.parsed_data and isinstance(cv.parsed_data, dict) and "error" not in cv.parsed_data:
        try:
            parsed_obj = CVExtractedData(**cv.parsed_data)
        except Exception:
            parsed_obj = None

    return CVResponse(
        id=cv.id,
        candidate_id=cv.candidate_id,
        file_name=cv.file_name,
        file_url=cv.file_url,
        file_size=cv.file_size,
        is_primary=bool(cv.is_primary),
        extraction_status=cv.extraction_status,
        extraction_error=cv.extraction_error,
        content_validated=bool(cv.content_validated),
        parsed_data=parsed_obj,
        created_at=cv.created_at,
    )


async def _resolve_candidate_profile_and_user(
    db: AsyncSession, candidate_id: str
) -> tuple[str, Optional[str]]:
    """Resolve CandidateProfile.id or User.id to (CandidateProfile.id, User.id)."""
    prof_res = await db.execute(
        select(CandidateProfile).where(
            (CandidateProfile.id == candidate_id) | (CandidateProfile.user_id == candidate_id)
        )
    )
    prof = prof_res.scalars().first()
    if prof:
        return prof.id, prof.user_id

    user_res = await db.execute(select(User).where(User.id == candidate_id))
    user_obj = user_res.scalars().first()
    if user_obj:
        new_prof = CandidateProfile(user_id=user_obj.id, title="Candidate Profile")
        db.add(new_prof)
        await db.flush()
        return new_prof.id, user_obj.id

    any_prof = (await db.execute(select(CandidateProfile))).scalars().first()
    if any_prof:
        return any_prof.id, any_prof.user_id
    return candidate_id, None


@router.get("", response_model=List[CVResponse])
async def get_candidate_cvs(candidate_id: Optional[str] = None, db: AsyncSession = Depends(get_db)):
    query = select(CV)
    if candidate_id:
        prof_res = await db.execute(
            select(CandidateProfile).where(
                (CandidateProfile.id == candidate_id) | (CandidateProfile.user_id == candidate_id)
            )
        )
        prof = prof_res.scalars().first()
        if prof:
            query = query.where((CV.candidate_id == prof.id) | (CV.candidate_id == candidate_id))
        else:
            query = query.where(CV.candidate_id == candidate_id)
    result = await db.execute(query.order_by(CV.created_at.desc()))
    return [_to_cv_response(c) for c in result.scalars().all()]


@router.get("/download/{storage_key}")
async def download_cv_file(
    storage_key: str,
    expires: int = Query(...),
    sig: str = Query(...)
):
    """
    OWASP secure token-protected CV download.
    Validates HMAC-SHA256 signature and expiration timestamp.
    """
    now = int(time.time())
    if now > expires:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Liên kết tải tệp tin đã hết hạn (quá 15 phút). Vui lòng yêu cầu liên kết mới."
        )

    sig_data = f"{storage_key}:{expires}".encode("utf-8")
    expected_sig = hmac.new(settings.SECRET_KEY.encode("utf-8"), sig_data, hashlib.sha256).hexdigest()[:16]

    if not hmac.compare_digest(sig, expected_sig):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chữ ký xác thực tệp không hợp lệ."
        )

    safe_name = os.path.basename(storage_key)
    file_path = os.path.join(settings.UPLOAD_DIR, safe_name)
    if not os.path.exists(file_path):
        raise HTTPException(status_code=404, detail="Tệp tin không tồn tại trên hệ thống.")

    return FileResponse(file_path, filename=safe_name)


@router.get("/{cv_id}", response_model=CVResponse)
async def get_cv_detail(cv_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(CV).where(CV.id == cv_id))
    c = result.scalars().first()
    if not c:
        raise HTTPException(status_code=404, detail="Không tìm thấy CV.")
    return _to_cv_response(c)


@router.post("/upload", response_model=CVResponse)
async def upload_and_process_cv(
    request: Request,
    file: UploadFile = File(...),
    candidate_id: str = Form("test-cand-1"),
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """
    Robust CV Upload and Processing Pipeline:
    Step 1: Validate file format, magic bytes, size (reject invalid immediately)
    Step 2: Extract text using PyMuPDF, python-docx, or Gemini Vision OCR
    Step 3: Validate extracted text quality (reject binary %PDF-, unreadable text)
    Step 4: Invoke Gemini AI / heuristic structured extraction
    Step 5: Generate and store dense vector embedding
    Step 6: Invalidate previous match results for replaced CV and ensure single primary CV
    """
    contents = await file.read()

    # Step 1: Validate file signature & format
    is_valid_file, file_type, file_err = validate_cv_file(file.filename, contents, file.content_type)
    if not is_valid_file:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=file_err)

    os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
    clean_base = re.sub(r'[^a-zA-Z0-9_-]', '_', os.path.splitext(file.filename or "cv")[0][:35]) or "cv"
    safe_storage_name = f"cv_{uuid.uuid4().hex[:10]}_{clean_base}.{file_type}"
    file_path = os.path.join(settings.UPLOAD_DIR, safe_storage_name)
    with open(file_path, "wb") as f:
        f.write(contents)

    saved_file_url = f"/uploads/{safe_storage_name}"

    # Step 2 & 3: Extract & Validate text quality
    raw_text, ext_ok, ext_err = extract_text_from_cv(contents, file.filename, file.content_type)

    effective_candidate_id = candidate_id
    if auth_payload and auth_payload.get("sub") and candidate_id in ("test-cand-1", "", None):
        effective_candidate_id = auth_payload["sub"]
    target_candidate_id, resolved_user_id = await _resolve_candidate_profile_and_user(db, effective_candidate_id)

    if not ext_ok:
        existing_count_res = await db.execute(select(CV.id).where(CV.candidate_id == target_candidate_id))
        has_existing = existing_count_res.scalars().first() is not None
        cv = CV(
            candidate_id=target_candidate_id,
            file_name=file.filename or "cv",
            file_url=saved_file_url,
            file_size=len(contents),
            mime_type=file.content_type or f"application/{file_type}",
            raw_text=None,
            is_primary=not has_existing,
            extraction_status="extraction_failed",
            extraction_error=ext_err,
            content_validated=False,
            parsed_data={"error": ext_err, "full_name": None, "missing_fields": [ext_err]},
            embedding=None
        )
        db.add(cv)
        await db.commit()
        await db.refresh(cv)
        return _to_cv_response(cv)



@router.get("/talent-pool")
async def search_talent_pool(
    q: Optional[str] = None,
    limit: int = Query(24, ge=1, le=60),
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Recruiter Talent Pool Search: proactively discover completed candidate CVs by skills/title."""
    if auth_payload and auth_payload.get("role") not in ("recruiter", "admin"):
        raise HTTPException(status_code=403, detail="Chỉ Nhà tuyển dụng mới có quyền tìm kiếm ứng viên.")

    res = await db.execute(
        select(CV)
        .options(selectinload(CV.candidate_profile))
        .where(CV.extraction_status == "completed")
        .order_by(CV.created_at.desc())
        .limit(120)
    )
    cvs = res.scalars().all()
    q_low = (q or "").strip().lower()

    results = []
    for cv in cvs:
        parsed = cv.parsed_data if isinstance(cv.parsed_data, dict) else {}
        name = parsed.get("full_name") or "Ứng viên HireSense"
        skills = parsed.get("hard_skills") or []
        summary = parsed.get("summary") or ""
        title = (cv.candidate_profile.title if cv.candidate_profile else None) or parsed.get("title") or "Ứng viên"
        location = (cv.candidate_profile.location if cv.candidate_profile else None) or parsed.get("address") or "Việt Nam"
        hay = f"{name} {title} {summary} {' '.join(skills)} {location}".lower()
        if q_low and q_low not in hay:
            continue
        results.append(
            {
                "cv_id": cv.id,
                "candidate_name": name,
                "title": title,
                "location": location,
                "years_of_experience": parsed.get("years_of_experience") or (cv.candidate_profile.years_of_experience if cv.candidate_profile else 0),
                "hard_skills": skills[:10],
                "summary": summary[:280],
                "created_at": cv.created_at,
            }
        )
        if len(results) >= limit:
            break
    return results


@router.post("/builder", response_model=CVResponse)
async def create_cv_from_builder(
    payload: Dict[str, Any] = Body(...),
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Online CV Builder: save a structured ATS-ready CV directly without uploading a PDF/DOCX file."""
    if not auth_payload or not auth_payload.get("sub"):
        raise HTTPException(status_code=401, detail="Vui lòng đăng nhập để tạo CV trực tuyến.")

    user_id = auth_payload["sub"]
    prof_res = await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user_id))
    profile = prof_res.scalars().first()
    if not profile:
        profile = CandidateProfile(user_id=user_id, title=str(payload.get("title") or "Ứng viên"))
        db.add(profile)
        await db.flush()

    full_name = str(payload.get("full_name") or "Ứng viên").strip()
    skills = [str(s).strip() for s in (payload.get("hard_skills") or []) if str(s).strip()]
    summary = str(payload.get("summary") or "").strip()
    experience_text = str(payload.get("experience_text") or "").strip()
    education_text = str(payload.get("education_text") or "").strip()

    parsed_data = {
        "full_name": full_name,
        "email": payload.get("email") or "",
        "phone": payload.get("phone") or "",
        "address": payload.get("address") or "",
        "summary": summary,
        "years_of_experience": float(payload.get("years_of_experience") or 1),
        "hard_skills": skills,
        "soft_skills": [str(s).strip() for s in (payload.get("soft_skills") or []) if str(s).strip()],
        "experience": [{"company_name": "Kinh nghiệm tổng hợp", "job_title": str(payload.get("title") or "Chuyên viên"), "is_current": True, "description": experience_text}] if experience_text else [],
        "education": [{"institution": education_text, "degree": "Đại học / Cao đẳng"}] if education_text else [],
        "certifications": [],
        "languages": [],
        "missing_fields": [],
    }
    raw_text = f"{full_name}\n{summary}\nSkills: {', '.join(skills)}\n{experience_text}\n{education_text}"
    emb_vec = generate_embedding(raw_text, fast=True)

    cv_obj = CV(
        candidate_id=profile.id,
        file_name=f"CV_Builder_{re.sub(r'[^a-zA-Z0-9]+', '_', full_name)}.pdf",
        file_url="#online-builder",
        file_size=len(raw_text.encode("utf-8")),
        mime_type="application/pdf",
        raw_text=raw_text,
        is_primary=True,
        extraction_status="completed",
        content_validated=True,
        parsed_data=parsed_data,
        embedding=emb_vec,
    )
    await db.execute(update(CV).where(CV.candidate_id == profile.id).values(is_primary=False))
    db.add(cv_obj)
    await db.commit()
    await db.refresh(cv_obj)
    return _to_cv_response(cv_obj)

    # Step 4: Structured extraction via Gemini / heuristic NLP
    try:
        extracted_json = await gemini_extract_structured_cv(raw_text)
    except Exception as e:
        extracted_json = {"error": str(e), "full_name": None, "missing_fields": ["Lỗi phân tích AI"]}

    candidate_name = extracted_json.get("full_name") or ""
    if "%PDF" in candidate_name or "/" in candidate_name:
        extracted_json["full_name"] = None

    # Step 5: Generate Embedding from valid CV text
    embedding_vec = generate_embedding(raw_text)

    # Step 6: Invalidate previous match results for CVs with same filename, and keep only 1 primary CV
    existing_same_name = await db.execute(
        select(CV).where(CV.candidate_id == target_candidate_id, CV.file_name == file.filename)
    )
    for old_cv in existing_same_name.scalars().all():
        await db.execute(delete(MatchResult).where(MatchResult.cv_id == old_cv.id))

    await db.execute(
        update(CV).where(CV.candidate_id == target_candidate_id).values(is_primary=False)
    )

    content_validated = bool(extracted_json.get("full_name") or extracted_json.get("hard_skills"))

    cv = CV(
        candidate_id=target_candidate_id,
        file_name=file.filename or "cv",
        file_url=saved_file_url,
        file_size=len(contents),
        mime_type=file.content_type or f"application/{file_type}",
        raw_text=raw_text[:20000],
        is_primary=True,
        extraction_status="completed",
        extraction_error=None,
        content_validated=content_validated,
        parsed_data=extracted_json,
        embedding=embedding_vec
    )
    db.add(cv)
    await db.flush()

    await log_audit_event(
        db,
        action="cv.uploaded",
        user_id=(auth_payload.get("sub") if auth_payload else None) or resolved_user_id,
        target_type="cv",
        target_id=cv.id,
        details={"file_name": cv.file_name, "content_validated": content_validated},
        request=request,
    )
    await db.commit()
    await db.refresh(cv)
    return _to_cv_response(cv)



@router.get("/talent-pool")
async def search_talent_pool(
    q: Optional[str] = None,
    limit: int = Query(24, ge=1, le=60),
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Recruiter Talent Pool Search: proactively discover completed candidate CVs by skills/title."""
    if auth_payload and auth_payload.get("role") not in ("recruiter", "admin"):
        raise HTTPException(status_code=403, detail="Chỉ Nhà tuyển dụng mới có quyền tìm kiếm ứng viên.")

    res = await db.execute(
        select(CV)
        .options(selectinload(CV.candidate_profile))
        .where(CV.extraction_status == "completed")
        .order_by(CV.created_at.desc())
        .limit(120)
    )
    cvs = res.scalars().all()
    q_low = (q or "").strip().lower()

    results = []
    for cv in cvs:
        parsed = cv.parsed_data if isinstance(cv.parsed_data, dict) else {}
        name = parsed.get("full_name") or "Ứng viên HireSense"
        skills = parsed.get("hard_skills") or []
        summary = parsed.get("summary") or ""
        title = (cv.candidate_profile.title if cv.candidate_profile else None) or parsed.get("title") or "Ứng viên"
        location = (cv.candidate_profile.location if cv.candidate_profile else None) or parsed.get("address") or "Việt Nam"
        hay = f"{name} {title} {summary} {' '.join(skills)} {location}".lower()
        if q_low and q_low not in hay:
            continue
        results.append(
            {
                "cv_id": cv.id,
                "candidate_name": name,
                "title": title,
                "location": location,
                "years_of_experience": parsed.get("years_of_experience") or (cv.candidate_profile.years_of_experience if cv.candidate_profile else 0),
                "hard_skills": skills[:10],
                "summary": summary[:280],
                "created_at": cv.created_at,
            }
        )
        if len(results) >= limit:
            break
    return results


@router.post("/builder", response_model=CVResponse)
async def create_cv_from_builder(
    payload: Dict[str, Any] = Body(...),
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Online CV Builder: save a structured ATS-ready CV directly without uploading a PDF/DOCX file."""
    if not auth_payload or not auth_payload.get("sub"):
        raise HTTPException(status_code=401, detail="Vui lòng đăng nhập để tạo CV trực tuyến.")

    user_id = auth_payload["sub"]
    prof_res = await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user_id))
    profile = prof_res.scalars().first()
    if not profile:
        profile = CandidateProfile(user_id=user_id, title=str(payload.get("title") or "Ứng viên"))
        db.add(profile)
        await db.flush()

    full_name = str(payload.get("full_name") or "Ứng viên").strip()
    skills = [str(s).strip() for s in (payload.get("hard_skills") or []) if str(s).strip()]
    summary = str(payload.get("summary") or "").strip()
    experience_text = str(payload.get("experience_text") or "").strip()
    education_text = str(payload.get("education_text") or "").strip()

    parsed_data = {
        "full_name": full_name,
        "email": payload.get("email") or "",
        "phone": payload.get("phone") or "",
        "address": payload.get("address") or "",
        "summary": summary,
        "years_of_experience": float(payload.get("years_of_experience") or 1),
        "hard_skills": skills,
        "soft_skills": [str(s).strip() for s in (payload.get("soft_skills") or []) if str(s).strip()],
        "experience": [{"company_name": "Kinh nghiệm tổng hợp", "job_title": str(payload.get("title") or "Chuyên viên"), "is_current": True, "description": experience_text}] if experience_text else [],
        "education": [{"institution": education_text, "degree": "Đại học / Cao đẳng"}] if education_text else [],
        "certifications": [],
        "languages": [],
        "missing_fields": [],
    }
    raw_text = f"{full_name}\n{summary}\nSkills: {', '.join(skills)}\n{experience_text}\n{education_text}"
    emb_vec = generate_embedding(raw_text, fast=True)

    cv_obj = CV(
        candidate_id=profile.id,
        file_name=f"CV_Builder_{re.sub(r'[^a-zA-Z0-9]+', '_', full_name)}.pdf",
        file_url="#online-builder",
        file_size=len(raw_text.encode("utf-8")),
        mime_type="application/pdf",
        raw_text=raw_text,
        is_primary=True,
        extraction_status="completed",
        content_validated=True,
        parsed_data=parsed_data,
        embedding=emb_vec,
    )
    await db.execute(update(CV).where(CV.candidate_id == profile.id).values(is_primary=False))
    db.add(cv_obj)
    await db.commit()
    await db.refresh(cv_obj)
    return _to_cv_response(cv_obj)


@router.put("/{cv_id}/parsed-data", response_model=CVResponse)
async def update_cv_parsed_data(
    cv_id: str,
    updated_data: Dict[str, Any] = Body(...),
    db: AsyncSession = Depends(get_db)
):
    """
    Allow candidate to review, correct, and confirm AI-extracted CV information.
    Invalidates cached MatchResults so future matches reflect updated skills.
    """
    result = await db.execute(select(CV).where(CV.id == cv_id))
    cv = result.scalars().first()
    if not cv:
        raise HTTPException(status_code=404, detail="Không tìm thấy CV.")

    current_data = dict(cv.parsed_data or {})
    current_data.pop("error", None)
    for key, val in updated_data.items():
        if val is not None:
            current_data[key] = val

    for list_field in ["hard_skills", "soft_skills", "education", "experience", "projects", "certifications", "languages"]:
        if list_field not in current_data:
            current_data[list_field] = []

    cv.parsed_data = current_data
    cv.content_validated = True
    cv.extraction_status = "completed"
    cv.extraction_error = None

    skills_text = " ".join(current_data.get("hard_skills", []))
    summary_text = current_data.get("summary", "") or ""
    combined_text = f"{cv.raw_text or ''} {skills_text} {summary_text}".strip()
    if combined_text:
        cv.embedding = generate_embedding(combined_text)

    # Invalidate cached match results for this CV when parsed skills/summary change
    await db.execute(delete(MatchResult).where(MatchResult.cv_id == cv.id))

    await db.commit()
    await db.refresh(cv)
    return _to_cv_response(cv)


@router.get("/talent-pool")
async def search_talent_pool(
    q: Optional[str] = None,
    limit: int = Query(24, ge=1, le=60),
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Recruiter Talent Pool Search: proactively discover completed candidate CVs by skills/title."""
    if auth_payload and auth_payload.get("role") not in ("recruiter", "admin"):
        raise HTTPException(status_code=403, detail="Chỉ Nhà tuyển dụng mới có quyền tìm kiếm ứng viên.")

    res = await db.execute(
        select(CV)
        .options(selectinload(CV.candidate_profile))
        .where(CV.extraction_status == "completed")
        .order_by(CV.created_at.desc())
        .limit(120)
    )
    cvs = res.scalars().all()
    q_low = (q or "").strip().lower()

    results = []
    for cv in cvs:
        parsed = cv.parsed_data if isinstance(cv.parsed_data, dict) else {}
        name = parsed.get("full_name") or "Ứng viên HireSense"
        skills = parsed.get("hard_skills") or []
        summary = parsed.get("summary") or ""
        title = (cv.candidate_profile.title if cv.candidate_profile else None) or parsed.get("title") or "Ứng viên"
        location = (cv.candidate_profile.location if cv.candidate_profile else None) or parsed.get("address") or "Việt Nam"
        hay = f"{name} {title} {summary} {' '.join(skills)} {location}".lower()
        if q_low and q_low not in hay:
            continue
        results.append(
            {
                "cv_id": cv.id,
                "candidate_name": name,
                "title": title,
                "location": location,
                "years_of_experience": parsed.get("years_of_experience") or (cv.candidate_profile.years_of_experience if cv.candidate_profile else 0),
                "hard_skills": skills[:10],
                "summary": summary[:280],
                "created_at": cv.created_at,
            }
        )
        if len(results) >= limit:
            break
    return results


@router.post("/builder", response_model=CVResponse)
async def create_cv_from_builder(
    payload: Dict[str, Any] = Body(...),
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Online CV Builder: save a structured ATS-ready CV directly without uploading a PDF/DOCX file."""
    if not auth_payload or not auth_payload.get("sub"):
        raise HTTPException(status_code=401, detail="Vui lòng đăng nhập để tạo CV trực tuyến.")

    user_id = auth_payload["sub"]
    prof_res = await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user_id))
    profile = prof_res.scalars().first()
    if not profile:
        profile = CandidateProfile(user_id=user_id, title=str(payload.get("title") or "Ứng viên"))
        db.add(profile)
        await db.flush()

    full_name = str(payload.get("full_name") or "Ứng viên").strip()
    skills = [str(s).strip() for s in (payload.get("hard_skills") or []) if str(s).strip()]
    summary = str(payload.get("summary") or "").strip()
    experience_text = str(payload.get("experience_text") or "").strip()
    education_text = str(payload.get("education_text") or "").strip()

    parsed_data = {
        "full_name": full_name,
        "email": payload.get("email") or "",
        "phone": payload.get("phone") or "",
        "address": payload.get("address") or "",
        "summary": summary,
        "years_of_experience": float(payload.get("years_of_experience") or 1),
        "hard_skills": skills,
        "soft_skills": [str(s).strip() for s in (payload.get("soft_skills") or []) if str(s).strip()],
        "experience": [{"company_name": "Kinh nghiệm tổng hợp", "job_title": str(payload.get("title") or "Chuyên viên"), "is_current": True, "description": experience_text}] if experience_text else [],
        "education": [{"institution": education_text, "degree": "Đại học / Cao đẳng"}] if education_text else [],
        "certifications": [],
        "languages": [],
        "missing_fields": [],
    }
    raw_text = f"{full_name}\n{summary}\nSkills: {', '.join(skills)}\n{experience_text}\n{education_text}"
    emb_vec = generate_embedding(raw_text, fast=True)

    cv_obj = CV(
        candidate_id=profile.id,
        file_name=f"CV_Builder_{re.sub(r'[^a-zA-Z0-9]+', '_', full_name)}.pdf",
        file_url="#online-builder",
        file_size=len(raw_text.encode("utf-8")),
        mime_type="application/pdf",
        raw_text=raw_text,
        is_primary=True,
        extraction_status="completed",
        content_validated=True,
        parsed_data=parsed_data,
        embedding=emb_vec,
    )
    await db.execute(update(CV).where(CV.candidate_id == profile.id).values(is_primary=False))
    db.add(cv_obj)
    await db.commit()
    await db.refresh(cv_obj)
    return _to_cv_response(cv_obj)


@router.post("/{cv_id}/ai-review", response_model=CVAIReviewResponse)
async def ai_review_cv(
    cv_id: str,
    body: Optional[CVAIReviewRequest] = Body(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Candidate/User AI Copilot: Evaluate CV ATS readiness and generate tailored summary & cover letter."""
    cv = (await db.execute(select(CV).where(CV.id == cv_id))).scalars().first()
    if not cv:
        raise HTTPException(status_code=404, detail="Không tìm thấy CV.")
    if cv.extraction_status in ("failed", "extraction_failed") or not cv.parsed_data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Không thể nhận xét CV bị lỗi trích xuất. Vui lòng tải CV hợp lệ hoặc bổ sung thông tin trước.",
        )

    job_data = None
    job_id = body.job_id if body else None
    if job_id:
        job = (
            await db.execute(
                select(Job)
                .options(selectinload(Job.company), selectinload(Job.job_skills).selectinload(JobSkill.skill))
                .where(Job.id == job_id)
            )
        ).scalars().first()
        if job:
            req_skills = [js.skill.name for js in (job.job_skills or []) if js.skill and js.is_required]
            job_data = {
                "title": job.title,
                "company_name": job.company.name if job.company else "Quý công ty",
                "description": job.description,
                "required_skills": req_skills,
            }

    review = await review_cv_with_ai(cv.parsed_data, job_data)
    return CVAIReviewResponse(cv_id=cv.id, job_id=job_id, **review)


@router.put("/{cv_id}/primary")
async def set_primary_cv(
    cv_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload)
):
    """Sets the designated CV as the primary CV for automatic job matching."""
    result = await db.execute(select(CV).where(CV.id == cv_id))
    target_cv = result.scalars().first()
    if not target_cv:
        raise HTTPException(status_code=404, detail="Không tìm thấy CV.")

    await db.execute(
        update(CV).where(CV.candidate_id == target_cv.candidate_id).values(is_primary=False)
    )
    target_cv.is_primary = True

    await log_audit_event(
        db,
        action="cv.set_primary",
        user_id=auth_payload.get("sub") if auth_payload else None,
        target_type="cv",
        target_id=cv_id,
        request=request
    )
    await db.commit()
    return {"status": "success", "message": "Đã đặt CV làm CV chính.", "cv_id": target_cv.id}


@router.delete("/{cv_id}")
async def delete_cv(
    cv_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload)
):
    """
    Deletes CV, associated match results, and physical storage object.
    """
    result = await db.execute(select(CV).where(CV.id == cv_id))
    cv = result.scalars().first()
    if not cv:
        raise HTTPException(status_code=404, detail="Không tìm thấy CV.")

    if cv.file_url:
        storage = get_storage_service()
        await storage.delete_file(cv.file_url.replace("/uploads/", ""))

    await db.execute(delete(MatchResult).where(MatchResult.cv_id == cv.id))
    await db.delete(cv)

    await log_audit_event(
        db,
        action="cv.deleted",
        user_id=auth_payload.get("sub") if auth_payload else None,
        target_type="cv",
        target_id=cv_id,
        details={"file_name": cv.file_name},
        request=request
    )
    await db.commit()
    return {"status": "success", "message": "Đã xóa CV thành công."}


# ================= AVATAR & COMPANY LOGO UPLOAD ENDPOINTS =================
@router.post("/upload-avatar")
async def upload_candidate_avatar(
    file: UploadFile = File(...),
    user_id: Optional[str] = Form(None),
    db: AsyncSession = Depends(get_db)
):
    """
    Upload and sanitize candidate avatar (JPG, PNG, WEBP, HEIC/HEIF).
    Fixes mobile orientation, crops to square, and limits to 5MB.
    """
    contents = await file.read()
    ok, img_url, err = process_and_save_image(contents, file.filename, max_size_mb=5, is_avatar=True)
    if not ok:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=err)

    return {
        "status": "success",
        "file_url": img_url,
        "message": "Tải ảnh đại diện thành công."
    }


@router.post("/upload-logo")
async def upload_company_logo(
    file: UploadFile = File(...),
    company_id: Optional[str] = Form(None),
    db: AsyncSession = Depends(get_db)
):
    """
    Upload and sanitize company logo (JPG, PNG, WEBP, HEIC/HEIF).
    """
    contents = await file.read()
    ok, img_url, err = process_and_save_image(contents, file.filename, max_size_mb=5, is_logo=True)
    if not ok:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=err)

    if company_id:
        res = await db.execute(select(Company).where(Company.id == company_id))
        comp = res.scalars().first()
        if comp:
            comp.logo_url = img_url
            await db.commit()

    return {
        "status": "success",
        "logo_url": img_url,
        "message": "Tải logo công ty thành công."
    }
