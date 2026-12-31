from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import or_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy.orm import selectinload

from app.ai.copilot import generate_interview_guide_with_ai
from app.ai.pipeline import calculate_hybrid_match
from app.api.v1.endpoints.jobs import extract_job_skills
from app.api.v1.endpoints.notifications import create_in_app_notification
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.email import send_interview_invitation_email
from app.core.security import get_current_user_payload
from app.models.entities import Application, ApplicationMessage, ApplicationStatus, CV, CompanyMember, Job, JobSkill, MatchResult, User
from app.schemas.all_schemas import (
    ApplicationCreate,
    ApplicationResponse,
    ApplicationStatusUpdate,
    GenericMessageResponse,
    InterviewGuideResponse,
    InterviewScheduleRequest,
    MatchScoreBreakdown,
)

router = APIRouter()
_INTERVIEW_GUIDE_CACHE: Dict[str, Dict[str, Any]] = {}


def _build_application_response(a: Application) -> ApplicationResponse:
    """Serialize an Application ORM instance including nested match breakdown."""
    parsed = (a.cv.parsed_data or {}) if a.cv and isinstance(a.cv.parsed_data, dict) else {}
    mr = a.match_result
    breakdown = None
    if mr:
        breakdown = MatchScoreBreakdown(
            overall_score=mr.overall_score,
            hard_skills_score=mr.hard_skills_score,
            semantic_score=mr.semantic_score,
            experience_score=mr.experience_score,
            matched_skills=mr.matched_skills or [],
            missing_required_skills=mr.missing_required_skills or [],
            missing_preferred_skills=mr.missing_preferred_skills or [],
            ai_explanation=mr.ai_explanation or "",
            recommendations=mr.recommendations or [],
        )

    return ApplicationResponse(
        id=a.id,
        job_id=a.job_id,
        job_title=a.job.title if a.job else None,
        company_name=a.job.company.name if a.job and a.job.company else None,
        candidate_id=a.candidate_id,
        candidate_name=parsed.get("full_name") or "Ứng viên",
        candidate_email=parsed.get("email") or "",
        cv_id=a.cv_id,
        status=a.status,
        cover_letter=a.cover_letter,
        internal_notes=a.internal_notes,
        interview_time=a.interview_time,
        interview_location=a.interview_location,
        match_score=mr.overall_score if mr else None,
        match_breakdown=breakdown,
        created_at=a.created_at,
    )


@router.get("", response_model=List[ApplicationResponse])
async def get_applications(
    candidate_id: Optional[str] = None,
    job_id: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload)
):
    query = select(Application).options(
        selectinload(Application.job).selectinload(Job.company),
        selectinload(Application.cv),
        selectinload(Application.match_result)
    )

    if auth_payload:
        role = auth_payload.get("role")
        user_id = auth_payload.get("sub")
        if role in ("candidate", "user"):
            query = query.where(Application.candidate_id == user_id)
        elif role == "recruiter":
            mem_res = await db.execute(
                select(CompanyMember.company_id).where(CompanyMember.user_id == user_id)
            )
            company_ids = list(mem_res.scalars().all())
            if company_ids:
                query = query.join(Application.job).where(
                    or_(
                        Job.company_id.in_(company_ids),
                        Job.creator_id == user_id,
                    )
                )
            else:
                query = query.join(Application.job).where(Job.creator_id == user_id)
        elif candidate_id:
            query = query.where(Application.candidate_id == candidate_id)
    elif candidate_id:
        query = query.where(Application.candidate_id == candidate_id)

    if job_id:
        query = query.where(Application.job_id == job_id)

    result = await db.execute(query.order_by(Application.created_at.desc()))
    apps = result.scalars().all()
    return [_build_application_response(a) for a in apps]


@router.post("", response_model=ApplicationResponse)
async def submit_application(
    data: ApplicationCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload)
):
    job = (await db.execute(
        select(Job)
        .options(selectinload(Job.company), selectinload(Job.job_skills).selectinload(JobSkill.skill))
        .where(Job.id == data.job_id)
    )).scalars().first()
    cv = (await db.execute(select(CV).where(CV.id == data.cv_id))).scalars().first()

    if not job or not cv:
        raise HTTPException(status_code=404, detail="Không tìm thấy việc làm hoặc CV.")

    if cv.extraction_status in ("failed", "extraction_failed"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Không thể ứng tuyển bằng CV bị lỗi trích xuất. Vui lòng tải lại CV hợp lệ hoặc bổ sung thông tin."
        )

    candidate_id = auth_payload.get("sub") if auth_payload else "user-cand-1"

    # Prevent duplicate active applications to the same job
    dup_res = await db.execute(
        select(Application).where(
            Application.job_id == data.job_id,
            Application.candidate_id == candidate_id,
            Application.status != ApplicationStatus.WITHDRAWN,
        )
    )
    if dup_res.scalars().first():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bạn đã nộp đơn ứng tuyển vào vị trí này rồi."
        )

    app_record = Application(
        job_id=data.job_id,
        candidate_id=candidate_id,
        cv_id=data.cv_id,
        status=ApplicationStatus.SUBMITTED,
        cover_letter=data.cover_letter,
    )
    db.add(app_record)
    await db.flush()

    if job.job_skills:
        job_req_skills = [js.skill.name for js in job.job_skills if js.skill and js.is_required]
        job_pref_skills = [js.skill.name for js in job.job_skills if js.skill and not js.is_required]
    else:
        job_req_skills, job_pref_skills = extract_job_skills(job.title, job.requirements, job.description)

    job_data_for_match = {
        "title": job.title,
        "description": job.description,
        "requirements": job.requirements,
        "required_skills": job_req_skills,
        "preferred_skills": job_pref_skills
    }
    breakdown = calculate_hybrid_match(cv.parsed_data or {}, job_data_for_match)

    match_rec = MatchResult(
        job_id=job.id,
        cv_id=cv.id,
        application_id=app_record.id,
        overall_score=breakdown["overall_score"],
        hard_skills_score=breakdown["hard_skills_score"],
        semantic_score=breakdown["semantic_score"],
        experience_score=breakdown["experience_score"],
        matched_skills=breakdown["matched_skills"],
        missing_required_skills=breakdown["missing_required_skills"],
        missing_preferred_skills=breakdown["missing_preferred_skills"],
        ai_explanation=breakdown["ai_explanation"],
        recommendations=breakdown["recommendations"],
    )
    db.add(match_rec)

    if job.creator_id:
        await create_in_app_notification(
            db,
            user_id=job.creator_id,
            title="Hồ sơ ứng tuyển mới",
            message=f"Có ứng viên mới nộp đơn cho vị trí '{job.title}' (Điểm khớp AI: {round(match_rec.overall_score)}%).",
            type="application_update",
            link="/recruiter/applications"
        )

    await create_in_app_notification(
        db,
        user_id=candidate_id,
        title="Ứng tuyển thành công",
        message=f"Hồ sơ của bạn đã được gửi thành công đến nhà tuyển dụng cho vị trí '{job.title}'.",
        type="application_update",
        link="/candidate/applications"
    )

    await log_audit_event(
        db,
        action="application.submitted",
        user_id=candidate_id,
        target_type="application",
        target_id=app_record.id,
        details={"job_id": job.id, "match_score": match_rec.overall_score},
        request=request
    )
    await db.commit()

    app_record.job = job
    app_record.cv = cv
    app_record.match_result = match_rec
    return _build_application_response(app_record)



@router.get("/{app_id}/messages")
async def list_application_messages(
    app_id: str,
    db: AsyncSession = Depends(get_db),
):
    """Retrieve direct chat messages between Recruiter and Candidate for an application."""
    res = await db.execute(
        select(ApplicationMessage)
        .where(ApplicationMessage.application_id == app_id)
        .order_by(ApplicationMessage.created_at.asc())
    )
    msgs = res.scalars().all()
    return [
        {
            "id": m.id,
            "application_id": m.application_id,
            "sender_id": m.sender_id,
            "sender_name": m.sender_name,
            "sender_role": m.sender_role,
            "content": m.content,
            "created_at": m.created_at,
        }
        for m in msgs
    ]


@router.post("/{app_id}/messages")
async def send_application_message(
    app_id: str,
    payload: Dict[str, Any],
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Send a direct message inside an application and notify the other party."""
    content = str(payload.get("content") or "").strip()
    if not content:
        raise HTTPException(status_code=400, detail="Nội dung tin nhắn không được để trống.")

    app_record = (await db.execute(
        select(Application).options(selectinload(Application.job)).where(Application.id == app_id)
    )).scalars().first()
    if not app_record:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn ứng tuyển.")

    sender_id = auth_payload.get("sub") if auth_payload else None
    sender_role = auth_payload.get("role") if auth_payload else "user"
    sender_user = (await db.execute(select(User).where(User.id == sender_id))).scalars().first() if sender_id else None
    sender_name = sender_user.full_name if sender_user else ("Nhà tuyển dụng" if sender_role == "recruiter" else "Ứng viên")

    msg = ApplicationMessage(
        application_id=app_id,
        sender_id=sender_id,
        sender_name=sender_name,
        sender_role=sender_role,
        content=content[:2000],
    )
    db.add(msg)

    recipient_id = app_record.candidate_id if sender_role in ("recruiter", "admin") else (app_record.job.creator_id if app_record.job else None)
    if recipient_id and recipient_id != sender_id:
        await create_in_app_notification(
            db,
            user_id=recipient_id,
            title=f"Tin nhắn mới từ {sender_name}",
            message=content[:120],
            type="application_update",
            link="/user/applications" if sender_role in ("recruiter", "admin") else "/recruiter/applications",
        )

    await db.commit()
    await db.refresh(msg)
    return {
        "id": msg.id,
        "application_id": msg.application_id,
        "sender_id": msg.sender_id,
        "sender_name": msg.sender_name,
        "sender_role": msg.sender_role,
        "content": msg.content,
        "created_at": msg.created_at,
    }


@router.delete("/{app_id}", response_model=GenericMessageResponse)
async def withdraw_application(
    app_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload)
):
    """Candidate withdrawal of their submitted application."""
    res = await db.execute(
        select(Application).options(selectinload(Application.job)).where(Application.id == app_id)
    )
    app_record = res.scalars().first()
    if not app_record:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn ứng tuyển.")

    user_id = auth_payload.get("sub") if auth_payload else None
    if user_id and app_record.candidate_id != user_id and auth_payload.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Bạn không có quyền rút hồ sơ này.")

    app_record.status = ApplicationStatus.WITHDRAWN

    if app_record.job and app_record.job.creator_id:
        await create_in_app_notification(
            db,
            user_id=app_record.job.creator_id,
            title="Ứng viên đã rút đơn",
            message=f"Ứng viên đã rút đơn ứng tuyển cho vị trí '{app_record.job.title}'.",
            type="application_update",
            link="/recruiter/applications"
        )

    await log_audit_event(
        db,
        action="application.withdrawn",
        user_id=user_id,
        target_type="application",
        target_id=app_record.id,
        request=request
    )
    await db.commit()
    return GenericMessageResponse(message="Rút đơn ứng tuyển thành công.", status="success")


@router.put("/{app_id}/status", response_model=ApplicationResponse)
async def update_application_status(
    app_id: str,
    data: ApplicationStatusUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload)
):
    res = await db.execute(
        select(Application).options(
            selectinload(Application.job).selectinload(Job.company),
            selectinload(Application.cv),
            selectinload(Application.match_result),
        ).where(Application.id == app_id)
    )
    app_record = res.scalars().first()
    if not app_record:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn ứng tuyển.")

    # Enforce RBAC when authenticated
    if auth_payload:
        role = auth_payload.get("role")
        user_id = auth_payload.get("sub")
        if role in ("candidate", "user"):
            if app_record.candidate_id != user_id or data.status != ApplicationStatus.WITHDRAWN:
                raise HTTPException(status_code=403, detail="Ứng viên chỉ có quyền rút đơn ứng tuyển của chính mình.")

    old_status = app_record.status
    app_record.status = data.status
    if data.internal_notes is not None:
        app_record.internal_notes = data.internal_notes

    # Human-in-the-loop (HITL) feedback: tune JobSkill.importance_weight based on HR decision
    if data.status in (ApplicationStatus.SHORTLISTED, ApplicationStatus.OFFERED, ApplicationStatus.REJECTED) and app_record.match_result:
        delta = 0.15 if data.status in (ApplicationStatus.SHORTLISTED, ApplicationStatus.OFFERED) else -0.05
        matched_set = {str(s).lower().strip() for s in (app_record.match_result.matched_skills or [])}
        if matched_set:
            js_res = await db.execute(
                select(JobSkill).options(selectinload(JobSkill.skill)).where(JobSkill.job_id == app_record.job_id)
            )
            for js in js_res.scalars().all():
                if js.skill and (js.skill.name.lower() in matched_set or js.skill.normalized_name in matched_set):
                    js.importance_weight = round(min(3.0, max(0.5, float(js.importance_weight or 1.0) + delta)), 2)

    status_text_map = {
        "reviewing": "đang được xem xét",
        "shortlisted": "đã được chọn vào danh sách phỏng vấn",
        "interviewed": "đã hoàn thành phỏng vấn",
        "offered": "đã được gửi lời mời nhận việc (Offer)",
        "rejected": "chưa phù hợp với đợt tuyển dụng này",
        "withdrawn": "đã được rút lại bởi ứng viên",
    }
    status_label = status_text_map.get(data.status, data.status)
    if app_record.job and data.status != ApplicationStatus.WITHDRAWN:
        await create_in_app_notification(
            db,
            user_id=app_record.candidate_id,
            title="Cập nhật trạng thái hồ sơ ứng tuyển",
            message=f"Hồ sơ của bạn cho vị trí '{app_record.job.title}' {status_label}.",
            type="application_update",
            link="/candidate/applications"
        )

    await log_audit_event(
        db,
        action="application.status_updated",
        user_id=auth_payload.get("sub") if auth_payload else None,
        target_type="application",
        target_id=app_record.id,
        details={"old_status": old_status, "new_status": data.status},
        request=request
    )
    await db.commit()
    return _build_application_response(app_record)



@router.get("/{app_id}/messages")
async def list_application_messages(
    app_id: str,
    db: AsyncSession = Depends(get_db),
):
    """Retrieve direct chat messages between Recruiter and Candidate for an application."""
    res = await db.execute(
        select(ApplicationMessage)
        .where(ApplicationMessage.application_id == app_id)
        .order_by(ApplicationMessage.created_at.asc())
    )
    msgs = res.scalars().all()
    return [
        {
            "id": m.id,
            "application_id": m.application_id,
            "sender_id": m.sender_id,
            "sender_name": m.sender_name,
            "sender_role": m.sender_role,
            "content": m.content,
            "created_at": m.created_at,
        }
        for m in msgs
    ]


@router.post("/{app_id}/messages")
async def send_application_message(
    app_id: str,
    payload: Dict[str, Any],
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Send a direct message inside an application and notify the other party."""
    content = str(payload.get("content") or "").strip()
    if not content:
        raise HTTPException(status_code=400, detail="Nội dung tin nhắn không được để trống.")

    app_record = (await db.execute(
        select(Application).options(selectinload(Application.job)).where(Application.id == app_id)
    )).scalars().first()
    if not app_record:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn ứng tuyển.")

    sender_id = auth_payload.get("sub") if auth_payload else None
    sender_role = auth_payload.get("role") if auth_payload else "user"
    sender_user = (await db.execute(select(User).where(User.id == sender_id))).scalars().first() if sender_id else None
    sender_name = sender_user.full_name if sender_user else ("Nhà tuyển dụng" if sender_role == "recruiter" else "Ứng viên")

    msg = ApplicationMessage(
        application_id=app_id,
        sender_id=sender_id,
        sender_name=sender_name,
        sender_role=sender_role,
        content=content[:2000],
    )
    db.add(msg)

    recipient_id = app_record.candidate_id if sender_role in ("recruiter", "admin") else (app_record.job.creator_id if app_record.job else None)
    if recipient_id and recipient_id != sender_id:
        await create_in_app_notification(
            db,
            user_id=recipient_id,
            title=f"Tin nhắn mới từ {sender_name}",
            message=content[:120],
            type="application_update",
            link="/user/applications" if sender_role in ("recruiter", "admin") else "/recruiter/applications",
        )

    await db.commit()
    await db.refresh(msg)
    return {
        "id": msg.id,
        "application_id": msg.application_id,
        "sender_id": msg.sender_id,
        "sender_name": msg.sender_name,
        "sender_role": msg.sender_role,
        "content": msg.content,
        "created_at": msg.created_at,
    }


@router.put("/{app_id}/schedule-interview", response_model=GenericMessageResponse)
async def schedule_interview(
    app_id: str,
    schedule_data: Dict[str, Any],
    request: Request,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload)
):
    """Recruiter schedules an interview with specific timestamp and location."""
    if auth_payload and auth_payload.get("role") not in ("recruiter", "admin"):
        raise HTTPException(status_code=403, detail="Chỉ Nhà tuyển dụng mới có quyền xếp lịch phỏng vấn.")

    res = await db.execute(
        select(Application).options(selectinload(Application.job)).where(Application.id == app_id)
    )
    app_record = res.scalars().first()
    if not app_record:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn ứng tuyển.")

    interview_time_str = schedule_data.get("interview_time")
    interview_location = schedule_data.get("interview_location", "Văn phòng công ty hoặc Google Meet")
    notes = schedule_data.get("notes")

    if interview_time_str:
        try:
            app_record.interview_time = datetime.fromisoformat(interview_time_str)
        except Exception:
            pass
    app_record.interview_location = interview_location
    app_record.status = ApplicationStatus.INTERVIEWED
    if notes:
        app_record.internal_notes = f"{app_record.internal_notes or ''}\nLịch phỏng vấn: {notes}".strip()

    if app_record.job:
        await create_in_app_notification(
            db,
            user_id=app_record.candidate_id,
            title="Lời mời phỏng vấn",
            message=f"Bạn có lịch phỏng vấn cho vị trí '{app_record.job.title}' tại {interview_location}.",
            type="interview",
            link="/candidate/applications"
        )

    await log_audit_event(
        db,
        action="application.interview_scheduled",
        user_id=auth_payload.get("sub") if auth_payload else None,
        target_type="application",
        target_id=app_record.id,
        details={"location": interview_location, "time": interview_time_str},
        request=request
    )
    await db.commit()

    return GenericMessageResponse(
        message="Lên lịch phỏng vấn thành công và đã thông báo tới ứng viên.",
        status="success"
    )


@router.post("/{app_id}/interview-guide", response_model=InterviewGuideResponse)
async def generate_application_interview_guide(
    app_id: str,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Recruiter Copilot: Summarize candidate strengths/risks and generate tailored interview questions."""
    if auth_payload and auth_payload.get("role") not in ("recruiter", "admin"):
        raise HTTPException(status_code=403, detail="Chỉ Nhà tuyển dụng mới có quyền tạo bộ câu hỏi phỏng vấn AI.")

    res = await db.execute(
        select(Application)
        .options(
            selectinload(Application.job),
            selectinload(Application.cv),
            selectinload(Application.match_result),
        )
        .where(Application.id == app_id)
    )
    app_record = res.scalars().first()
    if not app_record:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn ứng tuyển.")

    if auth_payload and auth_payload.get("role") == "recruiter" and app_record.job:
        mem_res = await db.execute(select(CompanyMember).where(CompanyMember.user_id == auth_payload["sub"]))
        company_ids = {m.company_id for m in mem_res.scalars().all()}
        if company_ids and app_record.job.company_id not in company_ids:
            raise HTTPException(status_code=403, detail="Bạn không có quyền truy cập hồ sơ ứng viên của công ty khác.")

    cache_key = f"{app_record.id}:{app_record.cv_id}:{app_record.job_id}"
    if cache_key in _INTERVIEW_GUIDE_CACHE:
        return InterviewGuideResponse(application_id=app_record.id, **_INTERVIEW_GUIDE_CACHE[cache_key])

    cv_parsed = (app_record.cv.parsed_data if app_record.cv and app_record.cv.parsed_data else {}) or {}
    job_data = {"title": app_record.job.title if app_record.job else "Vị trí tuyển dụng"}
    mr = app_record.match_result
    breakdown = {
        "overall_score": mr.overall_score if mr else 0,
        "matched_skills": (mr.matched_skills if mr else []) or [],
        "missing_required_skills": (mr.missing_required_skills if mr else []) or [],
    }
    guide = await generate_interview_guide_with_ai(cv_parsed, job_data, breakdown)
    _INTERVIEW_GUIDE_CACHE[cache_key] = guide
    return InterviewGuideResponse(application_id=app_record.id, **guide)


@router.post("/{app_id}/schedule-interview", response_model=ApplicationResponse)
async def schedule_interview(
    app_id: str,
    data: InterviewScheduleRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Recruiter schedules an interview for a candidate, updates status, notifies in-app & sends email."""
    if auth_payload and auth_payload.get("role") not in ("recruiter", "admin"):
        raise HTTPException(status_code=403, detail="Chỉ Nhà tuyển dụng mới có quyền đặt lịch phỏng vấn.")

    res = await db.execute(
        select(Application)
        .options(
            selectinload(Application.job).selectinload(Job.company),
            selectinload(Application.cv),
            selectinload(Application.match_result),
        )
        .where(Application.id == app_id)
    )
    app_record = res.scalars().first()
    if not app_record:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn ứng tuyển.")

    mode_prefix = "Online" if data.mode == "online" else "Offline"
    location_text = f"{mode_prefix}: {data.location_or_link.strip()}"[:250]
    app_record.interview_time = data.scheduled_at
    app_record.interview_location = location_text
    app_record.status = ApplicationStatus.SHORTLISTED
    if data.note:
        app_record.internal_notes = data.note.strip()

    formatted_time = data.scheduled_at.strftime("%H:%M ngày %d/%m/%Y")
    job_title = app_record.job.title if app_record.job else "Vị trí ứng tuyển"
    company_name = app_record.job.company.name if app_record.job and app_record.job.company else "Doanh nghiệp"

    await create_in_app_notification(
        db,
        user_id=app_record.candidate_id,
        title=f"Thư mời phỏng vấn: {job_title}",
        message=f"{company_name} hẹn phỏng vấn lúc {formatted_time} ({location_text}).",
        type="interview",
        link="/user/applications",
    )

    await log_audit_event(
        db,
        action="application.interview_scheduled",
        user_id=auth_payload.get("sub") if auth_payload else None,
        target_type="application",
        target_id=app_record.id,
        details={"scheduled_at": formatted_time, "mode": data.mode},
        request=request,
    )
    await db.commit()
    await db.refresh(app_record)

    # Best-effort email invitation to candidate
    cand_user = (await db.execute(select(User).where(User.id == app_record.candidate_id))).scalars().first()
    parsed = (app_record.cv.parsed_data or {}) if app_record.cv and isinstance(app_record.cv.parsed_data, dict) else {}
    target_email = (cand_user.email if cand_user else None) or parsed.get("email") or ""
    target_name = (cand_user.full_name if cand_user else None) or parsed.get("full_name") or "Ứng viên"
    if target_email:
        try:
            await send_interview_invitation_email(
                to_email=target_email,
                full_name=target_name,
                job_title=job_title,
                company_name=company_name,
                scheduled_at_text=formatted_time,
                mode=data.mode,
                location_or_link=data.location_or_link.strip(),
                note=(data.note or "").strip(),
            )
        except Exception:
            pass

    return _build_application_response(app_record)


@router.get("/{app_id}/messages")
async def list_application_messages(
    app_id: str,
    db: AsyncSession = Depends(get_db),
):
    """Retrieve direct chat messages between Recruiter and Candidate for an application."""
    res = await db.execute(
        select(ApplicationMessage)
        .where(ApplicationMessage.application_id == app_id)
        .order_by(ApplicationMessage.created_at.asc())
    )
    msgs = res.scalars().all()
    return [
        {
            "id": m.id,
            "application_id": m.application_id,
            "sender_id": m.sender_id,
            "sender_name": m.sender_name,
            "sender_role": m.sender_role,
            "content": m.content,
            "created_at": m.created_at,
        }
        for m in msgs
    ]


@router.post("/{app_id}/messages")
async def send_application_message(
    app_id: str,
    payload: Dict[str, Any],
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Send a direct message inside an application and notify the other party."""
    content = str(payload.get("content") or "").strip()
    if not content:
        raise HTTPException(status_code=400, detail="Nội dung tin nhắn không được để trống.")

    app_record = (await db.execute(
        select(Application).options(selectinload(Application.job)).where(Application.id == app_id)
    )).scalars().first()
    if not app_record:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn ứng tuyển.")

    sender_id = auth_payload.get("sub") if auth_payload else None
    sender_role = auth_payload.get("role") if auth_payload else "user"
    sender_user = (await db.execute(select(User).where(User.id == sender_id))).scalars().first() if sender_id else None
    sender_name = sender_user.full_name if sender_user else ("Nhà tuyển dụng" if sender_role == "recruiter" else "Ứng viên")

    msg = ApplicationMessage(
        application_id=app_id,
        sender_id=sender_id,
        sender_name=sender_name,
        sender_role=sender_role,
        content=content[:2000],
    )
    db.add(msg)

    recipient_id = app_record.candidate_id if sender_role in ("recruiter", "admin") else (app_record.job.creator_id if app_record.job else None)
    if recipient_id and recipient_id != sender_id:
        await create_in_app_notification(
            db,
            user_id=recipient_id,
            title=f"Tin nhắn mới từ {sender_name}",
            message=content[:120],
            type="application_update",
            link="/user/applications" if sender_role in ("recruiter", "admin") else "/recruiter/applications",
        )

    await db.commit()
    await db.refresh(msg)
    return {
        "id": msg.id,
        "application_id": msg.application_id,
        "sender_id": msg.sender_id,
        "sender_name": msg.sender_name,
        "sender_role": msg.sender_role,
        "content": msg.content,
        "created_at": msg.created_at,
    }
