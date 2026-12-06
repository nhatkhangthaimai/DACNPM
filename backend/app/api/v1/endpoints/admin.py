from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.api.v1.endpoints.jobs import invalidate_jobs_cache
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.security import require_role
from app.models.entities import (
    Application,
    AuditLog,
    CV,
    Company,
    Job,
    JobReport,
    JobStatus,
    MatchResult,
    User,
    UserRole,
)
from app.schemas.all_schemas import CompanyResponse, UserResponse

router = APIRouter()


@router.get("/stats")
async def get_admin_stats(
    db: AsyncSession = Depends(get_db),
    _auth: dict = Depends(require_role("admin"))
):
    """Real-time aggregated platform statistics for Admin Dashboard & System Reports."""
    total_users = (await db.execute(select(func.count(User.id)))).scalar() or 0
    candidate_count = (await db.execute(select(func.count(User.id)).where(User.role == UserRole.CANDIDATE))).scalar() or 0
    recruiter_count = (await db.execute(select(func.count(User.id)).where(User.role == UserRole.RECRUITER))).scalar() or 0
    total_companies = (await db.execute(select(func.count(Company.id)))).scalar() or 0
    verified_companies = (await db.execute(select(func.count(Company.id)).where(Company.verification_status == "verified"))).scalar() or 0
    total_jobs = (await db.execute(select(func.count(Job.id)))).scalar() or 0
    published_jobs = (await db.execute(select(func.count(Job.id)).where(Job.status == JobStatus.PUBLISHED))).scalar() or 0
    pending_jobs = (await db.execute(select(func.count(Job.id)).where(Job.status == JobStatus.PENDING_APPROVAL))).scalar() or 0
    total_cvs = (await db.execute(select(func.count(CV.id)))).scalar() or 0
    completed_cvs = (await db.execute(select(func.count(CV.id)).where(CV.extraction_status == "completed"))).scalar() or 0
    total_matches = (await db.execute(select(func.count(MatchResult.id)))).scalar() or 0
    total_applications = (await db.execute(select(func.count(Application.id)))).scalar() or 0
    pending_reports = (await db.execute(select(func.count(JobReport.id)).where(JobReport.status == "pending"))).scalar() or 0

    return {
        "total_users": total_users,
        "candidate_count": candidate_count,
        "recruiter_count": recruiter_count,
        "total_companies": total_companies,
        "verified_companies": verified_companies,
        "total_jobs": total_jobs,
        "published_jobs": published_jobs,
        "pending_jobs": pending_jobs,
        "total_cvs": total_cvs,
        "completed_cvs": completed_cvs,
        "cv_success_rate": round((completed_cvs / total_cvs) * 100, 1) if total_cvs > 0 else 100.0,
        "total_matches": total_matches,
        "total_applications": total_applications,
        "pending_reports": pending_reports,
    }


@router.get("/audit-logs")
async def list_audit_logs(
    limit: int = Query(30, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    _auth: dict = Depends(require_role("admin"))
):
    """Retrieve recent security & AI audit logs for Admin inspection."""
    res = await db.execute(
        select(AuditLog, User.email)
        .outerjoin(User, AuditLog.user_id == User.id)
        .order_by(AuditLog.created_at.desc())
        .limit(limit)
    )
    rows = res.all()
    return [
        {
            "id": log.id,
            "action": log.action,
            "user_id": log.user_id,
            "user_email": email or "System",
            "target_type": log.target_type,
            "target_id": log.target_id,
            "details": log.details or {},
            "ip_address": log.ip_address or "127.0.0.1",
            "created_at": log.created_at,
        }
        for log, email in rows
    ]


@router.get("/companies", response_model=List[CompanyResponse])
async def list_all_companies_admin(
    db: AsyncSession = Depends(get_db),
    _auth: dict = Depends(require_role("admin"))
):
    res = await db.execute(select(Company).order_by(Company.created_at.desc()))
    return res.scalars().all()


@router.get("/users", response_model=List[UserResponse])
async def list_users(
    role: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    _auth: dict = Depends(require_role("admin"))
):
    query = select(User)
    if role and role != "all":
        query = query.where(User.role == role)
    result = await db.execute(query.order_by(User.created_at.desc()))
    users = result.scalars().all()
    return [
        UserResponse(
            id=u.id,
            email=u.email,
            full_name=u.full_name,
            phone=u.phone,
            role=u.role,
            is_active=u.is_active,
            is_verified=u.is_verified,
            created_at=u.created_at
        )
        for u in users
    ]


@router.put("/users/{user_id}/toggle-active", response_model=UserResponse)
async def toggle_user_active(
    user_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _auth: dict = Depends(require_role("admin"))
):
    res = await db.execute(select(User).where(User.id == user_id))
    user = res.scalars().first()
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")

    if user.id == _auth.get("sub"):
        raise HTTPException(status_code=400, detail="Không thể tự khóa tài khoản quản trị đang đăng nhập.")

    user.is_active = not user.is_active
    await log_audit_event(
        db,
        action="admin.toggle_user_active",
        user_id=_auth["sub"],
        target_type="user",
        target_id=user.id,
        details={"email": user.email, "is_active": user.is_active},
        request=request
    )
    await db.commit()
    await db.refresh(user)

    return UserResponse(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        phone=user.phone,
        role=user.role,
        is_active=user.is_active,
        is_verified=user.is_verified,
        created_at=user.created_at
    )


@router.put("/jobs/{job_id}/moderate")
async def moderate_job(
    job_id: str,
    status: str,
    request: Request,
    rejection_reason: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    _auth: dict = Depends(require_role("admin"))
):
    res = await db.execute(select(Job).where(Job.id == job_id))
    job = res.scalars().first()
    if not job:
        raise HTTPException(status_code=404, detail="Không tìm thấy tin tuyển dụng.")

    job.status = status
    if rejection_reason is not None:
        job.rejection_reason = rejection_reason
    elif status == JobStatus.PUBLISHED:
        job.rejection_reason = None

    await log_audit_event(
        db,
        action="admin.moderate_job",
        user_id=_auth["sub"],
        target_type="job",
        target_id=job.id,
        details={"status": status, "rejection_reason": rejection_reason},
        request=request
    )
    await db.commit()
    invalidate_jobs_cache()

    return {"message": "Cập nhật trạng thái kiểm duyệt thành công", "job_id": job.id, "status": job.status}


@router.get("/reports")
async def list_job_reports(
    status_filter: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    _auth: dict = Depends(require_role("admin"))
):
    query = (
        select(JobReport, Job.title, Company.name)
        .outerjoin(Job, JobReport.job_id == Job.id)
        .outerjoin(Company, Job.company_id == Company.id)
        .order_by(JobReport.created_at.desc())
    )
    if status_filter and status_filter != "all":
        query = query.where(JobReport.status == status_filter)
    result = await db.execute(query)
    rows = result.all()
    return [
        {
            "id": r.id,
            "job_id": r.job_id,
            "job_title": job_title or "Tin tuyển dụng",
            "company_name": comp_name or "Doanh nghiệp",
            "reporter_id": r.reporter_id,
            "reason": r.reason,
            "details": r.details,
            "status": r.status,
            "action_taken": r.action_taken,
            "created_at": r.created_at,
            "updated_at": r.updated_at
        }
        for r, job_title, comp_name in rows
    ]


@router.put("/reports/{report_id}/action")
async def resolve_job_report(
    report_id: str,
    action: str,  # dismiss, suspend_job, mark_reviewed
    request: Request,
    notes: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    _auth: dict = Depends(require_role("admin"))
):
    res = await db.execute(select(JobReport).where(JobReport.id == report_id))
    report = res.scalars().first()
    if not report:
        raise HTTPException(status_code=404, detail="Không tìm thấy báo cáo.")

    report.status = "action_taken" if action == "suspend_job" else ("reviewed" if action == "mark_reviewed" else "dismissed")
    report.action_taken = action

    if action == "suspend_job":
        job_res = await db.execute(select(Job).where(Job.id == report.job_id))
        job = job_res.scalars().first()
        if job:
            job.status = JobStatus.REJECTED
            job.rejection_reason = f"Đình chỉ do vi phạm quy chuẩn an toàn: {notes or report.reason}"

    await log_audit_event(
        db,
        action="admin.resolve_job_report",
        user_id=_auth["sub"],
        target_type="job_report",
        target_id=report.id,
        details={"action": action, "notes": notes},
        request=request
    )
    await db.commit()
    invalidate_jobs_cache()
    return {"message": "Đã xử lý khiếu nại/báo cáo thành công.", "report_id": report.id, "status": report.status}


@router.put("/companies/{company_id}/verify")
async def verify_company(
    company_id: str,
    verification_status: str,  # verified, rejected, pending_verification
    request: Request,
    tax_id: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    _auth: dict = Depends(require_role("admin"))
):
    res = await db.execute(select(Company).where(Company.id == company_id))
    company = res.scalars().first()
    if not company:
        raise HTTPException(status_code=404, detail="Không tìm thấy doanh nghiệp.")

    company.verification_status = verification_status
    if tax_id:
        company.tax_id = tax_id
    if verification_status == "verified":
        company.verified_at = datetime.now(timezone.utc)
        company.status = "approved"

    await log_audit_event(
        db,
        action="admin.verify_company",
        user_id=_auth["sub"],
        target_type="company",
        target_id=company.id,
        details={"status": verification_status, "tax_id": tax_id},
        request=request
    )
    await db.commit()
    invalidate_jobs_cache()
    return {
        "message": f"Cập nhật xác minh doanh nghiệp: {verification_status}",
        "company_id": company.id,
        "verification_status": company.verification_status
    }
