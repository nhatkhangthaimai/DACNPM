import asyncio
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker

from app.ai.copilot import evaluate_mock_interview_answer
from app.ai.pipeline import calculate_hybrid_match
from app.api.v1.endpoints.companies import get_company_detail, list_company_reviews
from app.core.database import Base
from app.core.security import get_password_hash
from app.core.task_queue import enqueue_background_task, start_task_workers, stop_task_workers
from app.models.entities import (
    Application,
    ApplicationMessage,
    ApplicationStatus,
    CV,
    CandidateProfile,
    Company,
    CompanyReview,
    Job,
    JobAlert,
    JobStatus,
    SavedJob,
    User,
    UserRole,
)


@pytest.mark.asyncio
async def test_mock_interview_and_hybrid_match():
    res = calculate_hybrid_match(
        {"hard_skills": ["Python", "FastAPI"], "years_of_experience": 3, "embedding": [0.9, 0.1, 0.0]},
        {
            "title": "Backend Engineer",
            "required_skills": ["Python", "FastAPI", "Docker"],
            "skill_weights": {"python": 2.0, "fastapi": 1.5, "docker": 1.0},
            "experience_level": "mid",
            "embedding": [0.85, 0.15, 0.0],
        },
    )
    assert res["overall_score"] > 70.0
    assert "Vector Ngữ nghĩa Gemini/pgvector" in res["ai_explanation"]

    mock = await evaluate_mock_interview_answer(
        job_title="Backend Engineer",
        question="Tell me about a project.",
        answer="Tôi đã xây dựng API bằng Python và FastAPI giúp giảm 40% độ trễ hệ thống trong 2 tháng cho 10000 người dùng.",
        cv_skills=["Python", "FastAPI"],
    )
    assert 40 <= mock["score"] <= 100
    assert len(mock["strengths"]) >= 1
    assert mock["sample_better_answer"]


@pytest.mark.asyncio
async def test_saved_jobs_reviews_messages_alerts_and_queue():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    AsyncSess = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with AsyncSess() as db:
        u = User(id="u1", email="u1@test.com", hashed_password=get_password_hash("123456"), full_name="An", role=UserRole.USER)
        prof = CandidateProfile(id="p1", user_id="u1", title="Dev")
        comp = Company(id="c1", name="Acme", slug="acme", status="approved")
        job = Job(id="j1", company_id="c1", title="Python Dev", description="D", requirements="R", location="HN", status=JobStatus.PUBLISHED)
        cv = CV(id="cv1", candidate_id="p1", file_name="cv.pdf", file_url="/cv.pdf", file_size=100, mime_type="application/pdf", extraction_status="completed", parsed_data={"full_name": "An", "hard_skills": ["Python"]})
        app = Application(id="a1", job_id="j1", candidate_id="u1", cv_id="cv1", status=ApplicationStatus.SUBMITTED)
        db.add_all([u, prof, comp, job, cv, app])
        db.add(SavedJob(user_id="u1", job_id="j1"))
        db.add(CompanyReview(company_id="c1", user_id="u1", reviewer_name="An", rating=4, title="Good", pros="Great culture"))
        db.add(ApplicationMessage(application_id="a1", sender_id="u1", sender_name="An", sender_role="user", content="Xin chào HR"))
        db.add(JobAlert(user_id="u1", email="u1@test.com", keywords="Python", location="HN"))
        await db.commit()

        comp_detail = await get_company_detail("c1", db)
        reviews = await list_company_reviews("c1", db)
        assert comp_detail.avg_rating == 4.0
        assert len(reviews) == 1

    # Verify background task queue
    flag = []
    start_task_workers(1)
    async def _job():
        flag.append("done")
    enqueue_background_task(_job)
    await asyncio.sleep(0.1)
    await stop_task_workers()
    assert flag == ["done"]

    await engine.dispose()
