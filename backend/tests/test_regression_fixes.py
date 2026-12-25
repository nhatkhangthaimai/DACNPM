import os
import pymupdf as fitz
import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.core.config import settings
from app.core.security import create_access_token
from app.models.entities import AuditLog, CV, CompatVector, Job, JobSkill, MatchResult, Skill, UserRole
import app.models.entities as entities_mod


def _build_pdf_bytes(text: str) -> bytes:
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((50, 72), text)
    return doc.write()


@pytest.mark.anyio
class TestRegressionAndQualityFixes:
    """Validates security, cache invalidation, deduplication, and multi-industry fixes."""

    async def test_cv_upload_primary_uniqueness_and_physical_delete(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        pdf1 = _build_pdf_bytes("Nguyen Van A\nEmail: a@example.com\nKỹ năng: Python, FastAPI, Docker\nKinh nghiệm: 3 năm")
        pdf2 = _build_pdf_bytes("Nguyen Van A\nEmail: a@example.com\nKỹ năng: Python, FastAPI, PostgreSQL\nKinh nghiệm: 4 năm")

        res1 = await client.post(
            "/api/v1/cvs/upload",
            files={"file": ("cv_first.pdf", pdf1, "application/pdf")},
            data={"candidate_id": "test-cand-1"},
        )
        assert res1.status_code == 200
        cv1 = res1.json()
        assert cv1["is_primary"] is True

        # Ensure audit log recorded real User.id ("test-cand-1"), never CandidateProfile.id ("test-cand-profile-1")
        audit_row = (
            await db_session.execute(
                select(AuditLog).where(AuditLog.action == "cv.uploaded", AuditLog.target_id == cv1["id"])
            )
        ).scalars().first()
        assert audit_row is not None
        assert audit_row.user_id == "test-cand-1"
        assert audit_row.user_id != cv1["candidate_id"]

        res2 = await client.post(
            "/api/v1/cvs/upload",
            files={"file": ("cv_second.pdf", pdf2, "application/pdf")},
            data={"candidate_id": "test-cand-1"},
        )
        assert res2.status_code == 200
        cv2 = res2.json()
        assert cv2["is_primary"] is True

        # Previous CV must have been demoted to non-primary
        get_cv1 = await client.get(f"/api/v1/cvs/{cv1['id']}")
        assert get_cv1.status_code == 200
        assert get_cv1.json()["is_primary"] is False

        # Delete second CV and assert physical file removed from isolated UPLOAD_DIR
        saved_rel = cv2["file_url"].replace("/uploads/", "")
        saved_disk_path = os.path.join(settings.UPLOAD_DIR, saved_rel)
        assert os.path.exists(saved_disk_path)

        del_res = await client.delete(f"/api/v1/cvs/{cv2['id']}")
        assert del_res.status_code == 200
        assert del_res.json()["status"] == "success"
        assert not os.path.exists(saved_disk_path)

    async def test_cv_parsed_data_edit_invalidates_match_cache(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        cv = CV(
            id="cv-cache-inv-1",
            candidate_id="test-cand-1",
            file_name="cache_inv.pdf",
            file_url="/uploads/cache_inv.pdf",
            file_size=512,
            mime_type="application/pdf",
            extraction_status="completed",
            parsed_data={"full_name": "Test User", "hard_skills": ["Python"], "experience": []},
        )
        db_session.add(cv)
        await db_session.commit()

        match_res = await client.post(
            "/api/v1/matching/calculate",
            json={"cv_id": "cv-cache-inv-1", "job_id": "test-job-1"},
        )
        assert match_res.status_code == 200

        # Confirm cached row exists
        cached = (await db_session.execute(select(MatchResult).where(MatchResult.cv_id == "cv-cache-inv-1"))).scalars().first()
        assert cached is not None

        # Edit parsed skills -> cache row must be invalidated
        upd_res = await client.put(
            "/api/v1/cvs/cv-cache-inv-1/parsed-data",
            json={"hard_skills": ["Python", "FastAPI", "PostgreSQL", "Docker"]},
        )
        assert upd_res.status_code == 200

        cached_after = (await db_session.execute(select(MatchResult).where(MatchResult.cv_id == "cv-cache-inv-1"))).scalars().first()
        assert cached_after is None

    async def test_non_it_matching_uses_job_skills_not_python_fallback(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        sk_acc = Skill(id="sk-acc-1", name="Kế toán tổng hợp", normalized_name="kế toán tổng hợp", category="hard")
        sk_misa = Skill(id="sk-acc-2", name="MISA", normalized_name="misa", category="hard")
        job = Job(
            id="job-acc-1",
            company_id="test-comp-1",
            title="Chuyên viên Tài chính",
            description="Lập báo cáo thu chi và quyết toán nội bộ.",
            requirements="Cẩn thận, trung thực.",
            job_type="full_time",
            location="Hà Nội",
            status="published",
        )
        db_session.add_all([sk_acc, sk_misa, job])
        await db_session.flush()
        db_session.add_all([
            JobSkill(job_id="job-acc-1", skill_id="sk-acc-1", is_required=True, importance_weight=1.0),
            JobSkill(job_id="job-acc-1", skill_id="sk-acc-2", is_required=True, importance_weight=1.0),
        ])
        cv = CV(
            id="cv-acc-1",
            candidate_id="test-cand-1",
            file_name="ke_toan.pdf",
            file_url="/uploads/ke_toan.pdf",
            file_size=500,
            mime_type="application/pdf",
            extraction_status="completed",
            parsed_data={"full_name": "Trần Thu Hà", "hard_skills": ["Kế toán tổng hợp", "MISA"], "experience": [{"job_title": "Kế toán"}]},
        )
        db_session.add(cv)
        await db_session.commit()

        res = await client.post("/api/v1/matching/calculate", json={"cv_id": "cv-acc-1", "job_id": "job-acc-1"})
        assert res.status_code == 200
        body = res.json()
        assert body["hard_skills_score"] == 100.0
        assert "Python" not in body["missing_required_skills"]

    async def test_job_update_syncs_skills_and_rbac_blocks_candidate(self, client: AsyncClient):
        cand_token = create_access_token(subject="test-cand-1", role=UserRole.CANDIDATE)
        rec_token = create_access_token(subject="test-rec-1", role=UserRole.RECRUITER)

        # Candidate blocked from creating/editing jobs
        forbidden_create = await client.post(
            "/api/v1/jobs",
            headers={"Authorization": f"Bearer {cand_token}"},
            json={
                "title": "Fake Job",
                "description": "desc",
                "requirements": "req",
                "location": "Hà Nội",
            },
        )
        assert forbidden_create.status_code == 403

        # Recruiter/Admin update syncs required_skills
        upd_res = await client.put(
            "/api/v1/jobs/test-job-1",
            headers={"Authorization": f"Bearer {rec_token}"},
            json={"required_skills": ["Python", "Redis", "Kubernetes"]},
        )
        assert upd_res.status_code == 200
        assert "Kubernetes" in upd_res.json()["required_skills"]

    async def test_duplicate_application_blocked_and_candidate_profile_persists(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        cand_token = create_access_token(subject="test-cand-1", role=UserRole.CANDIDATE)
        headers = {"Authorization": f"Bearer {cand_token}"}

        cv = CV(
            id="cv-app-dup-1",
            candidate_id="test-cand-1",
            file_name="app_dup.pdf",
            file_url="/uploads/app_dup.pdf",
            file_size=500,
            mime_type="application/pdf",
            extraction_status="completed",
            parsed_data={"full_name": "Nguyễn Văn An", "hard_skills": ["Python"]},
        )
        db_session.add(cv)
        await db_session.commit()

        r1 = await client.post(
            "/api/v1/applications",
            headers=headers,
            json={"job_id": "test-job-1", "cv_id": "cv-app-dup-1", "cover_letter": "Xin chào"},
        )
        assert r1.status_code == 200
        assert r1.json()["match_breakdown"] is not None

        r2 = await client.post(
            "/api/v1/applications",
            headers=headers,
            json={"job_id": "test-job-1", "cv_id": "cv-app-dup-1", "cover_letter": "Nộp lại"},
        )
        assert r2.status_code == 400

        # Candidate cannot self-offer via PUT status -> 403
        app_id = r1.json()["id"]
        bad_status = await client.put(
            f"/api/v1/applications/{app_id}/status",
            headers=headers,
            json={"status": "offered"},
        )
        assert bad_status.status_code == 403

        # Profile GET/PUT
        prof_put = await client.put(
            "/api/v1/auth/profile",
            headers=headers,
            json={"title": "Staff Python Engineer", "location": "Đà Nẵng", "expected_salary": 45000000},
        )
        assert prof_put.status_code == 200
        assert prof_put.json()["title"] == "Staff Python Engineer"
        assert prof_put.json()["location"] == "Đà Nẵng"

    async def test_admin_stats_audit_and_recruiter_data_export_without_profile(self, client: AsyncClient):
        admin_token = create_access_token(subject="test-admin-1", role=UserRole.ADMIN)
        rec_token = create_access_token(subject="test-rec-1", role=UserRole.RECRUITER)

        stats_res = await client.get("/api/v1/admin/stats", headers={"Authorization": f"Bearer {admin_token}"})
        assert stats_res.status_code == 200
        assert stats_res.json()["total_users"] >= 3

        logs_res = await client.get("/api/v1/admin/audit-logs", headers={"Authorization": f"Bearer {admin_token}"})
        assert logs_res.status_code == 200
        assert isinstance(logs_res.json(), list)

        # Recruiter has no CandidateProfile -> privacy export must still succeed cleanly!
        export_res = await client.get("/api/v1/privacy/export-data", headers={"Authorization": f"Bearer {rec_token}"})
        assert export_res.status_code == 200
        assert export_res.json()["cv_documents"] == []

    async def test_cors_and_pgvector_fallback_for_cloud_render(self, client: AsyncClient):
        from sqlalchemy.dialects import postgresql
        pg_dialect = postgresql.dialect()
        vec_type = CompatVector()

        original_flag = entities_mod.PGVECTOR_EXT_AVAILABLE
        try:
            entities_mod.PGVECTOR_EXT_AVAILABLE = False
            fallback_col = vec_type.load_dialect_impl(pg_dialect)
            col_name = fallback_col.__class__.__name__.upper()
            assert "JSON" in col_name and "VECTOR" not in col_name
        finally:
            entities_mod.PGVECTOR_EXT_AVAILABLE = original_flag

        # Verify CORS preflight echoes HTTPS Render origin cleanly with credentials enabled
        origin = "https://hiresense-frontend-test.onrender.com"
        preflight = await client.options(
            "/api/v1/auth/register/candidate",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type,authorization",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers.get("access-control-allow-origin") == origin
        assert preflight.headers.get("access-control-allow-credentials") == "true"

        health = await client.get("/health")
        assert health.status_code == 200
        assert health.json()["storage"] == "writable"

        # Verify unhandled exceptions inside ASGI pipeline preserve CORS headers for browser clients
        from httpx import ASGITransport
        from starlette.middleware.cors import CORSMiddleware
        from app.main import CatchUnhandledExceptionsMiddleware

        async def crashing_app(scope, receive, send):
            raise RuntimeError("Simulated DB crash")

        cors_wrapped = CORSMiddleware(
            CatchUnhandledExceptionsMiddleware(crashing_app),
            allow_origin_regex=r"https?://.*",
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )
        async with AsyncClient(transport=ASGITransport(app=cors_wrapped), base_url="http://test") as err_client:
            err_res = await err_client.post("/boom", headers={"Origin": origin})
        assert err_res.status_code == 500
        assert err_res.headers.get("access-control-allow-origin") == origin
        assert err_res.headers.get("access-control-allow-credentials") == "true"

    async def test_smtp_password_reset_email_helper(self, monkeypatch):
        from app.core import email as email_mod
        from app.core.config import settings

        # 1. Gracefully skips when SMTP & HTTPS providers are not configured
        monkeypatch.setattr(settings, "SMTP_USER", "")
        monkeypatch.setattr(settings, "SMTP_PASSWORD", "")
        monkeypatch.setattr(settings, "BREVO_API_KEY", "")
        monkeypatch.setattr(settings, "RESEND_API_KEY", "")
        monkeypatch.setattr(settings, "EMAIL_WEBHOOK_URL", "")
        assert await email_mod.send_password_reset_email("user@example.com", "Test User", "tok_123") is False

        # 2. Sends MIME email with reset link when SMTP is configured
        sent_messages = []

        class FakeSMTP:
            def __init__(self, host, port, timeout=10):
                self.host = host
                self.port = port

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def ehlo(self):
                pass

            def starttls(self):
                pass

            def login(self, user, pwd):
                assert user == "sender@gmail.com"
                assert pwd == "app-pass-123"

            def send_message(self, msg):
                sent_messages.append(msg)

        monkeypatch.setattr(settings, "SMTP_USER", "sender@gmail.com")
        monkeypatch.setattr(settings, "SMTP_PASSWORD", "app-pass-123")
        monkeypatch.setattr(settings, "FRONTEND_URL", "https://hiresense-frontend-c8u8.onrender.com")
        monkeypatch.setattr(email_mod.smtplib, "SMTP", FakeSMTP)

        ok = await email_mod.send_password_reset_email("user@example.com", "Test User", "tok_reset_abc")
        assert ok is True
        assert len(sent_messages) == 1
        assert sent_messages[0]["To"] == "user@example.com"
        plain_body = sent_messages[0].get_body(preferencelist=("plain",)).get_content()
        assert "tok_reset_abc" in plain_body
        assert "https://hiresense-frontend-c8u8.onrender.com/reset-password?token=tok_reset_abc" in plain_body

    async def test_register_general_user_role_and_profile(self, client: AsyncClient):
        res = await client.post(
            "/api/v1/auth/register/user",
            json={
                "email": "general.user.new@example.com",
                "password": "password123",
                "full_name": "Lê Minh Tâm",
                "phone": "0903456789",
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["role"] == "user"
        assert body["access_token"]

        prof = await client.get(
            "/api/v1/auth/profile",
            headers={"Authorization": f"Bearer {body['access_token']}"},
        )
        assert prof.status_code == 200
        assert prof.json()["full_name"] == "Lê Minh Tâm"

    async def test_recruiter_url_query_tool_and_ssrf_guard(self, client: AsyncClient, monkeypatch):
        from app.ai import url_extractor

        cand_token = create_access_token(subject="test-cand-1", role=UserRole.USER)
        rec_token = create_access_token(subject="test-rec-1", role=UserRole.RECRUITER)

        # 1. General user/candidate blocked with 403
        blocked = await client.post(
            "/api/v1/jobs/extract-from-url",
            headers={"Authorization": f"Bearer {cand_token}"},
            json={"url": "https://example.com/job"},
        )
        assert blocked.status_code == 403

        # 2. SSRF guard rejects localhost/private IP
        ssrf = await client.post(
            "/api/v1/jobs/extract-from-url",
            headers={"Authorization": f"Bearer {rec_token}"},
            json={"url": "http://127.0.0.1:8000/health"},
        )
        assert ssrf.status_code == 400

        # 3. Extracts real JobPosting JSON-LD + HTML cleanly for recruiter
        sample_html = """
        <html>
          <head>
            <title>Backend Python Developer - TechViet</title>
            <meta property="og:site_name" content="TechViet Corp" />
            <script type="application/ld+json">
              {"@type": "JobPosting", "title": "Backend Python Developer", "hiringOrganization": {"name": "TechViet Corp"}, "jobLocation": {"address": {"addressLocality": "TP. Hồ Chí Minh"}}}
            </script>
          </head>
          <body>
            <h1>Backend Python Developer</h1>
            <p>Phát triển hệ thống API hiệu năng cao với Python, FastAPI, PostgreSQL và Docker tại TP. Hồ Chí Minh.</p>
          </body>
        </html>
        """

        class FakeResp:
            status_code = 200
            text = sample_html

        class FakeAsyncClient:
            def __init__(self, *args, **kwargs):
                pass
            async def __aenter__(self):
                return self
            async def __aexit__(self, *args):
                return False
            async def get(self, url):
                return FakeResp()

        monkeypatch.setattr(url_extractor, "validate_public_http_url", lambda raw: raw)
        monkeypatch.setattr(url_extractor.httpx, "AsyncClient", FakeAsyncClient)
        monkeypatch.setattr(url_extractor, "genai", None)

        ok_res = await client.post(
            "/api/v1/jobs/extract-from-url",
            headers={"Authorization": f"Bearer {rec_token}"},
            json={"url": "https://careers.techviet.vn/jobs/backend-python"},
        )
        assert ok_res.status_code == 200
        out = ok_res.json()
        assert out["title"] == "Backend Python Developer"
        assert out["company_name"] == "TechViet Corp"
        assert "Python" in out["required_skills"]
        assert "FastAPI" in out["required_skills"]

    async def test_ai_copilot_endpoints_and_semantic_search(
        self, client: AsyncClient, db_session: AsyncSession, monkeypatch
    ):
        from app.ai import copilot

        monkeypatch.setattr(copilot, "_has_gemini", lambda: False)

        rec_token = create_access_token(subject="test-rec-1", role=UserRole.RECRUITER)
        user_token = create_access_token(subject="test-cand-1", role=UserRole.USER)

        # 1. AI JD Draft (Recruiter)
        draft_res = await client.post(
            "/api/v1/jobs/ai-draft",
            headers={"Authorization": f"Bearer {rec_token}"},
            json={"title": "Senior Python FastAPI Developer", "experience_level": "senior", "keywords": ["Python", "FastAPI"]},
        )
        assert draft_res.status_code == 200
        assert "Senior Python FastAPI Developer" in draft_res.json()["title"]
        assert "Python" in draft_res.json()["required_skills"]

        # 2. Semantic Search
        sem_res = await client.get("/api/v1/jobs/semantic-search", params={"q": "Python FastAPI backend"})
        assert sem_res.status_code == 200, sem_res.text
        assert isinstance(sem_res.json(), list) and len(sem_res.json()) >= 1

        # 3. CV AI Review + Application Interview Guide
        cv = CV(
            id="cv-copilot-1",
            candidate_id="test-cand-1",
            file_name="copilot_cv.pdf",
            file_url="/uploads/copilot_cv.pdf",
            file_size=500,
            mime_type="application/pdf",
            extraction_status="completed",
            parsed_data={
                "full_name": "Lê Minh Tâm",
                "email": "tam@example.com",
                "phone": "0903456789",
                "hard_skills": ["Python", "FastAPI", "PostgreSQL", "Docker"],
                "experience": [{"company_name": "VNTech", "job_title": "Backend Dev", "is_current": True}],
            },
        )
        db_session.add(cv)
        await db_session.commit()

        rev_res = await client.post(
            "/api/v1/cvs/cv-copilot-1/ai-review",
            json={"job_id": "test-job-1"},
        )
        assert rev_res.status_code == 200
        assert rev_res.json()["ats_score"] >= 70
        assert len(rev_res.json()["suggested_cover_letter"]) > 20

        app_res = await client.post(
            "/api/v1/applications",
            headers={"Authorization": f"Bearer {user_token}"},
            json={"job_id": "test-job-1", "cv_id": "cv-copilot-1"},
        )
        assert app_res.status_code == 200
        app_id = app_res.json()["id"]

        guide_res = await client.post(
            f"/api/v1/applications/{app_id}/interview-guide",
            headers={"Authorization": f"Bearer {rec_token}"},
        )
        assert guide_res.status_code == 200
        assert len(guide_res.json()["interview_questions"]) >= 3
