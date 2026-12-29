"""
Real-world URL Query & Structured Recruitment Extractor for Recruiters.
Fetches a public HTTP/HTTPS webpage safely (with SSRF checks), strips HTML/JSON-LD,
and extracts structured Job/Company details via Gemini AI with deterministic fallback.
"""

import asyncio
import ipaddress
import json
import re
import socket
from html.parser import HTMLParser
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import httpx

from app.ai.pipeline import COMMON_MULTI_INDUSTRY_SKILLS, genai
from app.core.config import settings


def _extract_skills_from_text(title: str, body_text: str) -> Tuple[List[str], List[str]]:
    """Extract required and preferred skills from arbitrary job text using multi-industry taxonomy."""
    req_skills: List[str] = []
    pref_skills: List[str] = []
    title_l = title.lower()
    body_l = body_text.lower()
    for skill in COMMON_MULTI_INDUSTRY_SKILLS:
        pat = r'(?:\b|\s|^)' + re.escape(skill.lower()) + r'(?:\b|\s|$|[,\.\:\;\(\)])'
        if re.search(pat, title_l):
            if skill not in req_skills:
                req_skills.append(skill)
        elif re.search(pat, body_l):
            if len(req_skills) < 8:
                if skill not in req_skills:
                    req_skills.append(skill)
            elif skill not in pref_skills:
                pref_skills.append(skill)
    return req_skills[:12], pref_skills[:8]


class _ReadableHTMLParser(HTMLParser):
    """Extract clean visible text, <title>, meta descriptions, and JSON-LD scripts from HTML."""

    def __init__(self) -> None:
        super().__init__()
        self._skip_depth = 0
        self._in_title = False
        self._in_json_ld = False
        self.title_parts: List[str] = []
        self.meta_desc: Optional[str] = None
        self.og_site: Optional[str] = None
        self.json_ld_blocks: List[str] = []
        self._current_ld: List[str] = []
        self.text_parts: List[str] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        t = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        if t in ("script", "style", "noscript", "svg"):
            if t == "script" and attr_map.get("type", "").lower() == "application/ld+json":
                self._in_json_ld = True
                self._current_ld = []
            else:
                self._skip_depth += 1
        elif t == "title":
            self._in_title = True
        elif t == "meta":
            name = attr_map.get("name", "").lower()
            prop = attr_map.get("property", "").lower()
            content = attr_map.get("content", "").strip()
            if content and (name == "description" or prop == "og:description") and not self.meta_desc:
                self.meta_desc = content
            if content and prop == "og:site_name" and not self.og_site:
                self.og_site = content
        elif t in ("br", "p", "div", "li", "h1", "h2", "h3", "h4", "tr"):
            self.text_parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "script" and self._in_json_ld:
            self._in_json_ld = False
            raw_ld = "".join(self._current_ld).strip()
            if raw_ld:
                self.json_ld_blocks.append(raw_ld)
            self._current_ld = []
        elif t in ("script", "style", "noscript", "svg") and self._skip_depth > 0:
            self._skip_depth -= 1
        elif t == "title":
            self._in_title = False

    def handle_data(self, data: str) -> None:
        if self._in_json_ld:
            self._current_ld.append(data)
            return
        if self._skip_depth > 0:
            return
        cleaned = data.strip()
        if not cleaned:
            return
        if self._in_title:
            self.title_parts.append(cleaned)
        self.text_parts.append(cleaned + " ")


def validate_public_http_url(raw_url: str) -> str:
    """Validate URL format and block private/loopback/internal addresses (SSRF protection)."""
    url = (raw_url or "").strip()
    if not url:
        raise ValueError("Vui lòng nhập đường dẫn URL hợp lệ.")
    if not re.match(r"^https?://", url, re.IGNORECASE):
        url = "https://" + url

    parsed = urlparse(url)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.hostname:
        raise ValueError("Chỉ hỗ trợ đường dẫn HTTP hoặc HTTPS hợp lệ.")

    host = parsed.hostname.lower()
    if host in ("localhost", "0.0.0.0") or host.endswith((".local", ".internal", ".localhost")):
        raise ValueError("Không được phép truy vấn địa chỉ nội bộ hoặc localhost.")

    try:
        ip_obj = ipaddress.ip_address(host)
        if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved or ip_obj.is_multicast:
            raise ValueError("Không được phép truy vấn địa chỉ IP nội bộ.")
    except ValueError as exc:
        if "Không được phép" in str(exc):
            raise
        # Hostname is a domain name; resolve and verify it doesn't map to a private IP
        try:
            infos = socket.getaddrinfo(host, None)
            for info in infos:
                addr_str = info[4][0]
                resolved_ip = ipaddress.ip_address(addr_str)
                if (
                    resolved_ip.is_private
                    or resolved_ip.is_loopback
                    or resolved_ip.is_link_local
                    or resolved_ip.is_reserved
                ):
                    raise ValueError("Tên miền trỏ về địa chỉ IP nội bộ không được phép.")
        except socket.gaierror:
            raise ValueError(f"Không thể phân giải tên miền '{host}'. Vui lòng kiểm tra lại link.")

    return url


def _extract_json_ld_job(blocks: List[str]) -> Dict[str, Any]:
    """Extract fields if the webpage embeds schema.org JobPosting JSON-LD."""
    for block in blocks:
        try:
            data = json.loads(block)
        except Exception:
            continue
        candidates = data if isinstance(data, list) else [data]
        for item in candidates:
            if not isinstance(item, dict):
                continue
            item_type = str(item.get("@type", "")).lower()
            if "jobposting" in item_type:
                org = item.get("hiringOrganization") or {}
                loc = item.get("jobLocation") or {}
                if isinstance(loc, list) and loc:
                    loc = loc[0]
                addr = loc.get("address") if isinstance(loc, dict) else {}
                loc_text = ""
                if isinstance(addr, dict):
                    loc_text = addr.get("addressLocality") or addr.get("addressRegion") or ""
                raw_desc = str(item.get("description") or "")
                clean_desc = re.sub(r"<(br|p|li|div)[^>]*>", "\n", raw_desc, flags=re.IGNORECASE)
                clean_desc = re.sub(r"<[^>]+>", " ", clean_desc)
                clean_desc = re.sub(r"\n{3,}", "\n\n", clean_desc).strip()

                sal_min: Optional[int] = None
                sal_max: Optional[int] = None
                base_sal = item.get("baseSalary")
                if isinstance(base_sal, dict):
                    val = base_sal.get("value")
                    if isinstance(val, dict):
                        try:
                            if val.get("minValue") is not None:
                                sal_min = int(float(val["minValue"]))
                            if val.get("maxValue") is not None:
                                sal_max = int(float(val["maxValue"]))
                            if sal_min is None and val.get("value") is not None:
                                sal_min = int(float(val["value"]))
                        except (TypeError, ValueError):
                            pass

                return {
                    "title": item.get("title"),
                    "company_name": org.get("name") if isinstance(org, dict) else None,
                    "location": loc_text or None,
                    "description": clean_desc or None,
                    "employment_type": str(item.get("employmentType") or "").lower(),
                    "salary_min": sal_min,
                    "salary_max": sal_max,
                }
    return {}


def _heuristic_extract_from_text(url: str, page_title: str, body_text: str, json_ld: Dict[str, Any], og_site: Optional[str]) -> Dict[str, Any]:
    """Deterministic fallback extractor when Gemini API is unavailable."""
    title = (json_ld.get("title") or page_title or "Vị trí tuyển dụng từ Link").split("|")[0].split(" - ")[0].strip()[:180]
    company_name = json_ld.get("company_name") or og_site or urlparse(url).hostname
    desc_text = json_ld.get("description") or body_text[:1500]
    req_skills, pref_skills = _extract_skills_from_text(title, f"{body_text[:2500]} {desc_text}")

    lower = body_text.lower()
    job_type = "full_time"
    if "remote" in lower or "từ xa" in lower:
        job_type = "remote"
    elif "hybrid" in lower:
        job_type = "hybrid"
    elif "intern" in lower or "thực tập" in lower:
        job_type = "internship"
    elif "part-time" in lower or "bán thời gian" in lower:
        job_type = "part_time"

    exp_level = "mid"
    if "senior" in lower or "trưởng nhóm" in lower or "4+ năm" in lower:
        exp_level = "senior"
    elif "junior" in lower or "1-2 năm" in lower:
        exp_level = "junior"
    elif "fresher" in lower or "intern" in lower or "thực tập" in lower:
        exp_level = "entry"

    location = json_ld.get("location") or ("Hà Nội" if "hà nội" in lower else "Đà Nẵng" if "đà nẵng" in lower else "TP. Hồ Chí Minh")

    lines = [ln.strip() for ln in body_text.splitlines() if len(ln.strip()) > 25]
    description = desc_text[:2200] if json_ld.get("description") else ("\n".join(lines[:6])[:1800] or f"Tin tuyển dụng tham khảo từ {url}")
    requirements = "\n".join(lines[6:12])[:1500] or f"Kỹ năng liên quan: {', '.join(req_skills) or 'Trao đổi khi phỏng vấn'}"

    return {
        "source_url": url,
        "source_title": page_title or title,
        "title": title,
        "company_name": company_name,
        "location": location,
        "job_type": job_type,
        "salary_min": json_ld.get("salary_min"),
        "salary_max": json_ld.get("salary_max"),
        "experience_level": exp_level,
        "description": description,
        "requirements": requirements,
        "benefits": "",
        "required_skills": req_skills[:12],
        "preferred_skills": pref_skills[:8],
        "extraction_method": "json_ld_heuristic" if json_ld else "heuristic_html",
    }


async def query_and_extract_job_from_url(raw_url: str, use_ai: bool = True) -> Dict[str, Any]:
    """Fetch a real webpage URL and extract structured recruitment data."""
    url = validate_public_http_url(raw_url)

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
    }

    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True, headers=headers) as client:
            resp = await client.get(url)
    except httpx.TimeoutException:
        raise ValueError("Trang web phản hồi quá chậm (timeout 15s). Vui lòng thử link khác.")
    except Exception as exc:
        raise ValueError(f"Không thể kết nối tới đường dẫn: {str(exc)[:150]}")

    if resp.status_code in (401, 403, 429):
        raise ValueError(
            f"Trang web nguồn từ chối truy cập tự động (HTTP {resp.status_code}). Vui lòng chọn link công khai khác hoặc sao chép nội dung trực tiếp."
        )
    if resp.status_code >= 400:
        raise ValueError(f"Không thể tải nội dung trang web (HTTP {resp.status_code}).")

    html_content = resp.text[:250000]
    parser = _ReadableHTMLParser()
    parser.feed(html_content)

    page_title = " ".join(parser.title_parts).strip()
    json_ld = _extract_json_ld_job(parser.json_ld_blocks)
    raw_visible = re.sub(r"\n{3,}", "\n\n", "".join(parser.text_parts)).strip()

    if len(raw_visible) < 40 and not json_ld:
        raise ValueError("Trang web không chứa đủ văn bản có thể đọc (có thể yêu cầu JavaScript hoặc đăng nhập).")

    heuristic_result = _heuristic_extract_from_text(url, page_title, raw_visible, json_ld, parser.og_site)

    has_valid_key = bool(
        use_ai
        and settings.GEMINI_API_KEY
        and settings.GEMINI_API_KEY.strip()
        and settings.GEMINI_API_KEY != "your_gemini_api_key_here"
    )
    if not genai or not has_valid_key:
        return heuristic_result

    prompt = f"""
    Bạn là AI chuyên bóc tách dữ liệu tuyển dụng thực tế từ trang web.
    Hãy đọc nội dung trang web sau (URL: {url}, Tiêu đề trang: {page_title}) và trích xuất thông tin tin tuyển dụng (hoặc thông tin công ty/vị trí) thành JSON chuẩn.

    NỘI DUNG TRANG WEB:
    \"\"\"{raw_visible[:9000]}\"\"\"

    Chỉ trả về duy nhất JSON object hợp lệ với cấu trúc:
    {{
        "title": string,
        "company_name": string or null,
        "location": string,
        "job_type": "full_time" | "part_time" | "remote" | "hybrid" | "internship",
        "salary_min": integer or null (VND, nếu ghi triệu thì quy đổi x 1000000, nếu không rõ để null),
        "salary_max": integer or null,
        "experience_level": "entry" | "junior" | "mid" | "senior" | "lead",
        "description": string (tóm tắt mô tả công việc rõ ràng bằng tiếng Việt hoặc ngôn ngữ gốc),
        "requirements": string (các yêu cầu ứng viên),
        "benefits": string (quyền lợi nếu có, hoặc ""),
        "required_skills": [string] (tối đa 12 kỹ năng chuyên môn cốt lõi),
        "preferred_skills": [string] (tối đa 6 kỹ năng ưu tiên)
    }}
    """

    for model_name in list(dict.fromkeys([m for m in [settings.GEMINI_MODEL, "gemini-3.5-flash-lite", "gemini-3.5-flash"] if m])):
        try:
            model = genai.GenerativeModel(model_name)
            ai_resp = await asyncio.wait_for(
                asyncio.to_thread(model.generate_content, prompt, request_options={"timeout": 12.0}),
                timeout=15.0,
            )
            txt = (ai_resp.text or "").strip()
            if txt.startswith("```json"):
                txt = txt[7:]
            if txt.startswith("```"):
                txt = txt[3:]
            if txt.endswith("```"):
                txt = txt[:-3]
            parsed = json.loads(txt.strip())

            return {
                "source_url": url,
                "source_title": page_title or parsed.get("title"),
                "title": (parsed.get("title") or heuristic_result["title"])[:200],
                "company_name": parsed.get("company_name") or heuristic_result["company_name"],
                "location": parsed.get("location") or heuristic_result["location"],
                "job_type": parsed.get("job_type") if parsed.get("job_type") in ("full_time", "part_time", "remote", "hybrid", "internship") else heuristic_result["job_type"],
                "salary_min": parsed.get("salary_min") if isinstance(parsed.get("salary_min"), int) else None,
                "salary_max": parsed.get("salary_max") if isinstance(parsed.get("salary_max"), int) else None,
                "experience_level": parsed.get("experience_level") if parsed.get("experience_level") in ("entry", "junior", "mid", "senior", "lead") else heuristic_result["experience_level"],
                "description": parsed.get("description") or heuristic_result["description"],
                "requirements": parsed.get("requirements") or heuristic_result["requirements"],
                "benefits": parsed.get("benefits") or "",
                "required_skills": (parsed.get("required_skills") or heuristic_result["required_skills"])[:12],
                "preferred_skills": (parsed.get("preferred_skills") or heuristic_result["preferred_skills"])[:6],
                "extraction_method": f"gemini:{model_name}",
            }
        except Exception:
            continue

    return heuristic_result
