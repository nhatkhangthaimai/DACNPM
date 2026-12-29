"""
Real Multi-Industry Job Crawler & Sample-JD Purger.
Uses the URL extractor tool to fetch live job postings from public recruitment sites
across multiple industries and replaces old sample/seed JDs in PostgreSQL.
"""

import asyncio
import hashlib
import logging
import re
from typing import Any, Dict, List

import httpx
from sqlalchemy import delete, or_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.ai.pipeline import generate_embedding, normalize_skill
from app.ai.url_extractor import _extract_skills_from_text, query_and_extract_job_from_url
from app.models.entities import (
    Application,
    Company,
    CompanyMember,
    Job,
    JobReport,
    JobSkill,
    JobStatus,
    MatchResult,
    Skill,
    User,
    UserRole,
)

logger = logging.getLogger("hiresense.crawler")

TUYENDUNG43_LISTING_PAGES = [
    "https://tuyendung43.edu.vn/viec-lam",
    "https://tuyendung43.edu.vn/viec-lam?page=2",
    "https://tuyendung43.edu.vn/viec-lam?page=3",
]


async def purge_sample_jobs(session: AsyncSession) -> int:
    """
    Remove all sample/seed JDs (job-1..4, job-seed-*) and their dependent records.
    Preserves real crawled jobs (job-real-*) and recruiter-created jobs.
    """
    res = await session.execute(
        select(Job.id).where(
            or_(
                Job.id.like("job-seed-%"),
                Job.id.in_(["job-1", "job-2", "job-3", "job-4"]),
            )
        )
    )
    sample_ids = [row[0] for row in res.all()]
    if not sample_ids:
        return 0

    await session.execute(delete(JobSkill).where(JobSkill.job_id.in_(sample_ids)))
    await session.execute(delete(MatchResult).where(MatchResult.job_id.in_(sample_ids)))
    await session.execute(delete(Application).where(Application.job_id.in_(sample_ids)))
    await session.execute(delete(JobReport).where(JobReport.job_id.in_(sample_ids)))
    await session.execute(delete(Job).where(Job.id.in_(sample_ids)))

    # Also clean up empty legacy seed companies (and their CompanyMember rows)
    used_comp_ids = select(Job.company_id).distinct()
    empty_comp_res = await session.execute(
        select(Company.id).where(
            Company.id.like("comp-seed-%"),
            ~Company.id.in_(used_comp_ids),
        )
    )
    empty_comp_ids = [row[0] for row in empty_comp_res.all()]
    if empty_comp_ids:
        await session.execute(delete(CompanyMember).where(CompanyMember.company_id.in_(empty_comp_ids)))
        await session.execute(delete(Company).where(Company.id.in_(empty_comp_ids)))
    await session.commit()
    logger.info(f"Purged {len(sample_ids)} sample/seed JDs from database.")
    return len(sample_ids)


async def _discover_tuyendung43_urls(max_urls: int = 24) -> List[str]:
    """Discover real multi-industry job detail URLs from tuyendung43.edu.vn."""
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
        "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
    }
    discovered: List[str] = []
    seen = set()

    async with httpx.AsyncClient(timeout=15.0, follow_redirects=True, headers=headers) as client:
        for page_url in TUYENDUNG43_LISTING_PAGES:
            if len(discovered) >= max_urls:
                break
            try:
                resp = await client.get(page_url)
                if resp.status_code != 200:
                    continue
                matches = re.findall(
                    r'href=["\'](https://tuyendung43\.edu\.vn/viec-lam/[a-zA-Z0-9\-]+\-\d+\.html)["\']',
                    resp.text,
                )
                for m in matches:
                    if m not in seen:
                        seen.add(m)
                        discovered.append(m)
                        if len(discovered) >= max_urls:
                            break
            except Exception as exc:
                logger.warning(f"Failed listing {page_url}: {exc}")

    return discovered


async def _fetch_arbeitnow_jobs(max_jobs: int = 8) -> List[Dict[str, Any]]:
    """Fetch real international/remote tech & business jobs from Arbeitnow public API."""
    results: List[Dict[str, Any]] = []
    try:
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
            resp = await client.get("https://www.arbeitnow.com/api/job-board-api")
            if resp.status_code != 200:
                return results
            data = resp.json().get("data") or []
            for item in data[:max_jobs]:
                title = (item.get("title") or "").strip()
                company = (item.get("company_name") or "").strip()
                raw_desc = re.sub(r"<(br|p|li|div)[^>]*>", "\n", str(item.get("description") or ""), flags=re.IGNORECASE)
                clean_desc = re.sub(r"<[^>]+>", " ", raw_desc)
                clean_desc = re.sub(r"\n{3,}", "\n\n", clean_desc).strip()[:2200]
                if not title or not company:
                    continue
                req_skills, pref_skills = _extract_skills_from_text(title, clean_desc)
                tags = [str(t).strip() for t in (item.get("tags") or []) if t][:5]
                for t in tags:
                    if t not in req_skills and len(req_skills) < 10:
                        req_skills.append(t)
                results.append(
                    {
                        "source_url": item.get("url") or f"https://www.arbeitnow.com/view/{item.get('slug', '')}",
                        "title": title[:180],
                        "company_name": company[:120],
                        "location": "Remote" if item.get("remote") else (item.get("location") or "Remote")[:100],
                        "job_type": "remote" if item.get("remote") else "full_time",
                        "salary_min": None,
                        "salary_max": None,
                        "experience_level": "mid",
                        "description": clean_desc or title,
                        "requirements": f"Kỹ năng chuyên môn: {', '.join(req_skills) or 'Xem chi tiết mô tả công việc.'}",
                        "benefits": f"Nguồn tin thực tế: {item.get('url', 'Arbeitnow')}",
                        "required_skills": req_skills[:12],
                        "preferred_skills": pref_skills[:6],
                    }
                )
    except Exception as exc:
        logger.warning(f"Failed fetching Arbeitnow jobs: {exc}")
    return results


async def _get_or_create_company(session: AsyncSession, company_name: str, industry: str = "Đa ngành nghề") -> Company:
    clean_name = (company_name or "Doanh nghiệp Tuyển dụng").strip()[:120]
    slug = re.sub(r"[^a-z0-9]+", "-", clean_name.lower()).strip("-")[:80] or "company"
    company_id = "comp-real-" + hashlib.md5(slug.encode("utf-8")).hexdigest()[:10]

    res = await session.execute(select(Company).where(or_(Company.id == company_id, Company.name == clean_name)))
    existing = res.scalars().first()
    if existing:
        return existing

    comp = Company(
        id=company_id,
        name=clean_name,
        slug=f"{slug}-{company_id[-4:]}",
        industry=industry,
        description=f"Doanh nghiệp tuyển dụng thực tế được đồng bộ tự động ({clean_name}).",
        verification_status="verified",
        status="approved",
    )
    session.add(comp)
    await session.flush()
    return comp


async def _upsert_skill(session: AsyncSession, skill_name: str) -> Skill:
    clean_name = skill_name.strip()[:80]
    norm = (normalize_skill(clean_name) or clean_name.lower())[:80]
    res = await session.execute(
        select(Skill).where(or_(Skill.normalized_name == norm, Skill.name == clean_name))
    )
    sk = res.scalars().first()
    if sk:
        return sk
    sk = Skill(
        name=clean_name,
        normalized_name=norm,
        category="hard",
    )
    session.add(sk)
    await session.flush()
    return sk


async def crawl_and_import_real_jobs(
    session: AsyncSession,
    max_vn_jobs: int = 22,
    max_global_jobs: int = 8,
) -> Dict[str, int]:
    """
    Crawl live recruitment websites using url_extractor and save real multi-industry JDs.
    """
    purged = await purge_sample_jobs(session)

    # Pick a default recruiter creator for imported jobs
    rec_res = await session.execute(
        select(User).where(User.role.in_([UserRole.RECRUITER, UserRole.ADMIN])).limit(1)
    )
    creator = rec_res.scalars().first()
    if not creator:
        return {"purged_samples": purged, "imported": 0}

    vn_urls = await _discover_tuyendung43_urls(max_urls=max_vn_jobs)
    sem = asyncio.Semaphore(6)

    async def _extract_one(u: str) -> Dict[str, Any] | None:
        async with sem:
            try:
                return await query_and_extract_job_from_url(u, use_ai=False)
            except Exception as exc:
                logger.warning(f"Skip URL {u}: {exc}")
                return None

    extracted_vn = [r for r in await asyncio.gather(*[_extract_one(u) for u in vn_urls]) if r]
    extracted_global = await _fetch_arbeitnow_jobs(max_jobs=max_global_jobs)

    all_items = extracted_vn + extracted_global
    imported = 0

    for item in all_items:
        source_url = item.get("source_url") or ""
        title = (item.get("title") or "").strip()
        if not title:
            continue

        job_hash = hashlib.md5(f"{source_url}|{title}".encode("utf-8")).hexdigest()[:12]
        job_id = f"job-real-{job_hash}"

        exists = (await session.execute(select(Job.id).where(Job.id == job_id))).scalar_one_or_none()
        if exists:
            continue

        company = await _get_or_create_company(
            session,
            item.get("company_name") or "Doanh nghiệp Tuyển dụng",
        )

        desc = item.get("description") or title
        reqs = item.get("requirements") or "Trao đổi chi tiết khi phỏng vấn."
        benefits = item.get("benefits") or f"Nguồn tin thực tế: {source_url}"
        if source_url and source_url not in benefits:
            benefits = f"{benefits}\nNguồn tin gốc: {source_url}".strip()

        emb_text = f"{title} {desc[:400]} {' '.join(item.get('required_skills') or [])}"
        try:
            emb_vec = await asyncio.to_thread(generate_embedding, emb_text, False)
        except Exception:
            emb_vec = generate_embedding(emb_text, fast=True)

        job = Job(
            id=job_id,
            company_id=company.id,
            creator_id=creator.id,
            title=title[:200],
            description=desc,
            requirements=reqs,
            benefits=benefits,
            job_type=item.get("job_type") or "full_time",
            location=(item.get("location") or "Đà Nẵng")[:120],
            salary_min=item.get("salary_min"),
            salary_max=item.get("salary_max"),
            currency="VND" if "tuyendung43" in source_url else "USD",
            experience_level=item.get("experience_level") or "mid",
            status=JobStatus.PUBLISHED,
            embedding=emb_vec,
        )
        session.add(job)
        await session.flush()

        seen_sk = set()
        for sk_name in (item.get("required_skills") or [])[:10]:
            norm = normalize_skill(sk_name)
            if not norm or norm in seen_sk:
                continue
            seen_sk.add(norm)
            sk = await _upsert_skill(session, sk_name)
            session.add(JobSkill(job_id=job.id, skill_id=sk.id, is_required=True, importance_weight=1.5))

        for sk_name in (item.get("preferred_skills") or [])[:5]:
            norm = normalize_skill(sk_name)
            if not norm or norm in seen_sk:
                continue
            seen_sk.add(norm)
            sk = await _upsert_skill(session, sk_name)
            session.add(JobSkill(job_id=job.id, skill_id=sk.id, is_required=False, importance_weight=1.0))

        imported += 1

    await session.commit()
    logger.info(f"Real job import finished: purged={purged}, imported={imported}")
    return {"purged_samples": purged, "imported": imported}
