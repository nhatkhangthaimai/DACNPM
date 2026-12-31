import os
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from app.core.config import settings
from app.api.v1.api import api_router
from app.core.database import engine, Base


async def seed_initial_data():
    from app.core.database import AsyncSessionLocal
    from app.core.security import get_password_hash
    from app.models.entities import User, UserRole, CandidateProfile, Company, CompanyMember, Job, JobStatus
    from sqlalchemy.future import select

    try:
        async with AsyncSessionLocal() as session:
            user_check = await session.execute(select(User).where(User.email == "admin@hiresense.ai"))
            if not user_check.scalars().first():
                print("[HireSense AI] Seeding initial admin, recruiter and candidate users...")
                admin = User(
                    id="user-admin-1",
                    email="admin@hiresense.ai",
                    hashed_password=get_password_hash("password123"),
                    full_name="Quản trị viên Hệ thống",
                    role=UserRole.ADMIN,
                    is_active=True,
                    is_verified=True,
                )
                recruiter = User(
                    id="user-rec-1",
                    email="hr.lead@vng.com.vn",
                    hashed_password=get_password_hash("password123"),
                    full_name="VNG Corporation HR",
                    role=UserRole.RECRUITER,
                    is_active=True,
                    is_verified=True,
                )
                candidate = User(
                    id="user-cand-1",
                    email="nguyenvanan.ai@gmail.com",
                    hashed_password=get_password_hash("password123"),
                    full_name="Nguyễn Văn An",
                    role=UserRole.CANDIDATE,
                    is_active=True,
                    is_verified=True,
                )
                session.add_all([admin, recruiter, candidate])
                await session.flush()

                profile = CandidateProfile(
                    id="profile-cand-1",
                    user_id=candidate.id,
                    title="Senior AI Engineer",
                    bio="Chuyên gia AI và Backend.",
                    location="TP.HCM",
                    years_of_experience=4.0
                )
                session.add(profile)

                company = Company(
                    id="comp-1",
                    name="VNG Corporation",
                    slug="vng-corporation",
                    industry="Công nghệ thông tin",
                    description="Kỳ lân công nghệ hàng đầu Việt Nam",
                    status="approved"
                )
                session.add(company)
                await session.flush()

                session.add(CompanyMember(company_id=company.id, user_id=recruiter.id, role="owner"))
                await session.commit()
                print("[HireSense AI] Base seed accounts created successfully.")
    except Exception as e:
        print(f"[HireSense AI] Notice on seeding: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Ensure uploads directory exists
    os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
    # Attempt to create tables on startup if database is available
    try:
        if "postgresql" in settings.DATABASE_URL:
            from sqlalchemy import text
            import app.models.entities as entities_mod
            try:
                async with engine.connect() as ext_conn:
                    autocommit_conn = await ext_conn.execution_options(isolation_level="AUTOCOMMIT")
                    await autocommit_conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector;"))
                    entities_mod.PGVECTOR_EXT_AVAILABLE = True
            except Exception as e:
                # Never poison the schema-creation transaction if pgvector extension isn't installed
                entities_mod.PGVECTOR_EXT_AVAILABLE = False
                print(f"[HireSense AI] Vector extension notice (using JSON fallback): {e}")

        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        print("[HireSense AI] Database tables verified successfully.")

        # Ensure pgvector HNSW indexes exist when PostgreSQL pgvector is active
        if "postgresql" in settings.DATABASE_URL and entities_mod.PGVECTOR_EXT_AVAILABLE:
            from sqlalchemy import text
            try:
                async with engine.begin() as idx_conn:
                    await idx_conn.execute(
                        text("CREATE INDEX IF NOT EXISTS ix_jobs_embedding_hnsw ON jobs USING hnsw (embedding vector_cosine_ops);")
                    )
                    await idx_conn.execute(
                        text("CREATE INDEX IF NOT EXISTS ix_cvs_embedding_hnsw ON cvs USING hnsw (embedding vector_cosine_ops);")
                    )
                print("[HireSense AI] pgvector HNSW indexes verified.")
            except Exception as hnsw_err:
                print(f"[HireSense AI] HNSW index notice: {hnsw_err}")

        from app.core.task_queue import start_task_workers
        start_task_workers(num_workers=2)

        # Seed initial base users
        await seed_initial_data()

        # Purge any legacy sample JDs and auto-crawl real multi-industry JDs in background
        try:
            import asyncio
            from sqlalchemy import func
            from sqlalchemy.future import select
            from app.core.database import AsyncSessionLocal
            from app.models.entities import Job, User, UserRole
            from app.core.security import get_password_hash
            from app.ai.real_job_crawler import purge_sample_jobs, crawl_and_import_real_jobs
            from app.api.v1.endpoints.jobs import invalidate_jobs_cache

            async with AsyncSessionLocal() as session:
                gen_user = (await session.execute(select(User).where(User.email == "user.demo@hiresense.ai"))).scalars().first()
                if not gen_user:
                    session.add(User(
                        id="user-general-1",
                        email="user.demo@hiresense.ai",
                        hashed_password=get_password_hash("password123"),
                        full_name="Lê Minh Tâm (Người dùng)",
                        phone="0903 456 789",
                        role=UserRole.USER,
                        is_active=True,
                        is_verified=True,
                    ))
                    await session.commit()

                purged = await purge_sample_jobs(session)
                real_count = (await session.execute(select(func.count(Job.id)).where(Job.id.like("job-real-%")))).scalar() or 0
                print(f"[HireSense AI] Startup JD check: purged_samples={purged}, existing_real_jobs={real_count}")

            if real_count < 10:
                async def _bg_crawl_real_jobs():
                    try:
                        async with AsyncSessionLocal() as bg_session:
                            res = await crawl_and_import_real_jobs(bg_session)
                            invalidate_jobs_cache()
                            print(f"[HireSense AI] Background real JD crawl completed: {res}")
                    except Exception as bg_err:
                        print(f"[HireSense AI] Background real JD crawl notice: {bg_err}")

                asyncio.create_task(_bg_crawl_real_jobs())
        except Exception as seed_err:
            print(f"[HireSense AI] Real JD initialization notice: {seed_err}")

    except Exception as e:
        print(f"[HireSense AI] Notice: Could not connect to database on startup ({e}). API running in fallback/standalone mode.")
    yield
    try:
        from app.core.task_queue import stop_task_workers
        await stop_task_workers()
    except Exception:
        pass


app = FastAPI(
    title=settings.PROJECT_NAME,
    version="1.0.0",
    description="Hệ thống Tuyển dụng Thông minh – Phân tích CV và Job Matching (HireSense AI - SIGNAL Edition)",
    openapi_url=f"{settings.API_V1_STR}/openapi.json",
    docs_url=f"{settings.API_V1_STR}/docs",
    redoc_url=f"{settings.API_V1_STR}/redoc",
    lifespan=lifespan
)

class CatchUnhandledExceptionsMiddleware:
    """Catch unhandled route exceptions inside CORSMiddleware so 500 JSON keeps CORS headers."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        try:
            await self.app(scope, receive, send)
        except Exception as exc:
            detail = (
                f"Lỗi máy chủ nội bộ: {str(exc)[:200]}"
                if settings.DEBUG
                else "Lỗi máy chủ nội bộ. Vui lòng thử lại sau."
            )
            response = JSONResponse(status_code=500, content={"detail": detail})
            await response(scope, receive, send)


# Register inner exception middleware BEFORE CORSMiddleware so CORSMiddleware wraps 500 responses too
app.add_middleware(CatchUnhandledExceptionsMiddleware)

# CORS Middleware (never mix literal "*" with allow_credentials=True)
cors_origins = settings.BACKEND_CORS_ORIGINS if isinstance(settings.BACKEND_CORS_ORIGINS, list) else []
explicit_cors_origins = [origin for origin in cors_origins if origin != "*"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=explicit_cors_origins,
    allow_origin_regex=r"https?://.*",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Mount Static Uploads
os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=settings.UPLOAD_DIR), name="uploads")

# Include API v1 Router
app.include_router(api_router, prefix=settings.API_V1_STR)


@app.get("/health", tags=["Health"])
async def health_check():
    from sqlalchemy import text
    from app.core.database import AsyncSessionLocal
    
    db_status = "healthy"
    try:
        async with AsyncSessionLocal() as session:
            await session.execute(text("SELECT 1"))
    except Exception as e:
        db_status = f"unhealthy: {str(e)[:100]}"

    storage_writable = os.access(settings.UPLOAD_DIR, os.W_OK) if os.path.exists(settings.UPLOAD_DIR) else False

    is_overall_healthy = "unhealthy" not in db_status

    return {
        "status": "healthy" if is_overall_healthy else "degraded",
        "database": db_status,
        "storage": "writable" if storage_writable else "error",
        "gemini_model": settings.GEMINI_MODEL,
        "ai_engine": "operational",
        "project": settings.PROJECT_NAME,
        "environment": settings.ENVIRONMENT,
        "api_docs": f"{settings.API_V1_STR}/docs"
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app.main:app", host="0.0.0.0", port=8000, reload=True)
