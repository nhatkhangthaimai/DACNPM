from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy.orm import selectinload

from app.api.v1.endpoints.jobs import invalidate_jobs_cache
from app.core.database import get_db
from app.core.security import get_current_user_payload
from app.models.entities import Company, CompanyMember, CompanyReview, User
from app.schemas.all_schemas import (
    CompanyBase,
    CompanyDetailResponse,
    CompanyResponse,
    CompanyReviewCreate,
    CompanyReviewResponse,
)

router = APIRouter()


@router.get("", response_model=List[CompanyResponse])
async def list_companies(
    search: Optional[str] = None,
    industry: Optional[str] = None,
    status_filter: Optional[str] = Query(None, alias="status"),
    limit: int = Query(50, ge=1, le=100),
    skip: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db)
):
    """List all companies with optional search, industry filter, and pagination."""
    query = select(Company)

    if status_filter and status_filter != "all":
        query = query.where(Company.status == status_filter)
    else:
        query = query.where(Company.status == "approved")

    if industry and industry != "all":
        query = query.where(Company.industry.ilike(f"%{industry}%"))

    if search:
        search_pattern = f"%{search}%"
        query = query.where(
            Company.name.ilike(search_pattern) |
            Company.description.ilike(search_pattern) |
            Company.address.ilike(search_pattern)
        )

    query = query.order_by(Company.created_at.desc()).offset(skip).limit(limit)
    result = await db.execute(query)
    return result.scalars().all()


@router.get("/me", response_model=CompanyResponse)
async def get_my_company(
    db: AsyncSession = Depends(get_db),
    current_user: Optional[dict] = Depends(get_current_user_payload)
):
    """Retrieve the company associated with the current recruiter."""
    if not current_user:
        result = await db.execute(select(Company).where(Company.status == "approved").limit(1))
        company = result.scalars().first()
        if not company:
            raise HTTPException(status_code=404, detail="Chưa có dữ liệu doanh nghiệp.")
        return company

    user_id = current_user.get("sub")
    mem_res = await db.execute(
        select(CompanyMember).options(selectinload(CompanyMember.company)).where(CompanyMember.user_id == user_id)
    )
    membership = mem_res.scalars().first()
    if membership and membership.company:
        return membership.company

    if current_user.get("role") == "admin":
        res = await db.execute(select(Company).limit(1))
        comp = res.scalars().first()
        if comp:
            return comp

    raise HTTPException(status_code=404, detail="Không tìm thấy doanh nghiệp của bạn.")


@router.get("/{company_id}", response_model=CompanyDetailResponse)
async def get_company_detail(company_id: str, db: AsyncSession = Depends(get_db)):
    """Retrieve details for a single company along with aggregated review rating."""
    result = await db.execute(select(Company).where(Company.id == company_id))
    company = result.scalars().first()
    if not company:
        raise HTTPException(status_code=404, detail="Không tìm thấy doanh nghiệp.")

    agg = (await db.execute(
        select(func.avg(CompanyReview.rating), func.count(CompanyReview.id))
        .where(CompanyReview.company_id == company_id)
    )).first()
    avg_rating = round(float(agg[0]), 1) if agg and agg[0] is not None else 0.0
    review_count = int(agg[1] or 0) if agg else 0

    return CompanyDetailResponse(
        id=company.id,
        name=company.name,
        slug=company.slug,
        logo_url=company.logo_url,
        website=company.website,
        industry=company.industry,
        company_size=company.company_size,
        address=company.address,
        description=company.description,
        status=company.status,
        verification_status=company.verification_status,
        tax_id=company.tax_id,
        created_at=company.created_at,
        avg_rating=avg_rating,
        review_count=review_count,
    )


@router.get("/{company_id}/reviews", response_model=List[CompanyReviewResponse])
async def list_company_reviews(company_id: str, db: AsyncSession = Depends(get_db)):
    """List candidate/employee reviews for a company."""
    res = await db.execute(
        select(CompanyReview)
        .where(CompanyReview.company_id == company_id)
        .order_by(CompanyReview.created_at.desc())
    )
    return res.scalars().all()


@router.post("/{company_id}/reviews", response_model=CompanyReviewResponse)
async def create_company_review(
    company_id: str,
    data: CompanyReviewCreate,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload),
):
    """Submit a company review (rating 1-5, pros/cons)."""
    if not auth_payload or not auth_payload.get("sub"):
        raise HTTPException(status_code=401, detail="Vui lòng đăng nhập để gửi đánh giá công ty.")

    company = (await db.execute(select(Company).where(Company.id == company_id))).scalars().first()
    if not company:
        raise HTTPException(status_code=404, detail="Không tìm thấy doanh nghiệp.")

    rating = max(1, min(5, int(data.rating)))
    user_obj = (await db.execute(select(User).where(User.id == auth_payload["sub"]))).scalars().first()
    reviewer_name = user_obj.full_name if user_obj else "Ứng viên HireSense"

    review = CompanyReview(
        company_id=company_id,
        user_id=auth_payload["sub"],
        reviewer_name=reviewer_name,
        rating=rating,
        title=data.title.strip()[:200],
        pros=data.pros.strip(),
        cons=(data.cons or "").strip() or None,
    )
    db.add(review)
    await db.commit()
    await db.refresh(review)
    return review


@router.put("/{company_id}", response_model=CompanyResponse)
async def update_company(
    company_id: str,
    data: CompanyBase,
    db: AsyncSession = Depends(get_db),
    auth_payload: Optional[dict] = Depends(get_current_user_payload)
):
    """Update company details with ownership verification when authenticated."""
    if auth_payload:
        role = auth_payload.get("role")
        if role not in ("recruiter", "admin"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Bạn không có quyền chỉnh sửa thông tin doanh nghiệp."
            )
        if role == "recruiter":
            mem_res = await db.execute(
                select(CompanyMember).where(
                    CompanyMember.user_id == auth_payload["sub"],
                    CompanyMember.company_id == company_id,
                )
            )
            if not mem_res.scalars().first():
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Bạn chỉ có thể cập nhật doanh nghiệp mà mình là thành viên."
                )

    result = await db.execute(select(Company).where(Company.id == company_id))
    company = result.scalars().first()
    if not company:
        raise HTTPException(status_code=404, detail="Không tìm thấy doanh nghiệp.")

    company.name = data.name
    company.website = data.website
    company.industry = data.industry
    company.company_size = data.company_size
    company.address = data.address
    company.description = data.description

    await db.commit()
    invalidate_jobs_cache()
    await db.refresh(company)
    return company
