"""
HireSense AI Copilot Engine:
1. Candidate/User Copilot: ATS CV Review, Summary Rewrite & Tailored Cover Letter
2. Recruiter Copilot: AI JD Generator & Personalized Interview Guide (Strengths, Risks, Questions)
Uses Gemini AI when configured with deterministic factual fallbacks for resilience.
"""

import asyncio
import json
from typing import Any, Dict, List, Optional

from app.ai.pipeline import gemini_generate_text, get_gemini_client, mask_pii_for_llm, normalize_skill
from app.core.config import settings


def _has_gemini() -> bool:
    return get_gemini_client() is not None


def _strip_json_fences(raw_text: str) -> str:
    txt = (raw_text or "").strip()
    if txt.startswith("```json"):
        txt = txt[7:]
    if txt.startswith("```"):
        txt = txt[3:]
    if txt.endswith("```"):
        txt = txt[:-3]
    return txt.strip()


async def _call_gemini_json(prompt: str) -> Optional[Dict[str, Any]]:
    if not _has_gemini():
        return None
    candidates = list(dict.fromkeys([m for m in [settings.GEMINI_MODEL, "gemini-3.5-flash-lite", "gemini-3.5-flash"] if m]))
    for model_name in candidates:
        try:
            raw = await asyncio.wait_for(
                asyncio.to_thread(gemini_generate_text, model_name, prompt),
                timeout=15.0,
            )
            parsed = json.loads(_strip_json_fences(raw))
            if isinstance(parsed, dict):
                parsed["_model_version"] = model_name
                return parsed
        except Exception:
            continue
    return None


async def review_cv_with_ai(
    cv_parsed: Dict[str, Any],
    job_data: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Evaluate CV ATS readiness, identify missing JD keywords, and draft tailored summary & cover letter."""
    full_name = cv_parsed.get("full_name") or "Ứng viên"
    hard_skills = cv_parsed.get("hard_skills") or []
    soft_skills = cv_parsed.get("soft_skills") or []
    summary = cv_parsed.get("summary") or ""
    experience = cv_parsed.get("experience") or []
    education = cv_parsed.get("education") or []

    # Deterministic baseline calculation
    ats_score = 45
    strengths: List[str] = []
    weaknesses: List[str] = []
    if cv_parsed.get("email") and cv_parsed.get("phone"):
        ats_score += 10
        strengths.append("Đầy đủ thông tin liên hệ (Email & Số điện thoại) giúp HR phản hồi nhanh.")
    else:
        weaknesses.append("Thiếu Email hoặc Số điện thoại rõ ràng ở đầu CV.")

    if len(hard_skills) >= 4:
        ats_score += 15
        strengths.append(f"Liệt kê rõ {len(hard_skills)} kỹ năng chuyên môn ({', '.join(hard_skills[:4])}).")
    else:
        weaknesses.append("Số lượng kỹ năng chuyên môn (Hard Skills) còn ít, nên bổ sung từ khóa theo ngành.")

    if len(experience) >= 1:
        ats_score += 15
        strengths.append("Có lịch sử kinh nghiệm làm việc/dự án cụ thể.")
    else:
        weaknesses.append("Chưa có mục kinh nghiệm hoặc dự án thực tế có mô tả kết quả đo lường được.")

    if len(education) >= 1:
        ats_score += 5
    if summary and len(summary) >= 30:
        ats_score += 10
    else:
        weaknesses.append("Phần Tóm tắt mục tiêu nghề nghiệp (Summary) còn sơ sài hoặc chưa có.")

    missing_keywords: List[str] = []
    job_title = ""
    company_name = ""
    if job_data:
        job_title = job_data.get("title") or ""
        company_name = job_data.get("company_name") or "Quý công ty"
        norm_cv = {normalize_skill(s) for s in hard_skills}
        for req in job_data.get("required_skills") or []:
            if normalize_skill(req) not in norm_cv:
                missing_keywords.append(req)
        if missing_keywords:
            weaknesses.append(f"CV đang thiếu một số từ khóa quan trọng của JD: {', '.join(missing_keywords[:5])}.")

    skills_preview = ", ".join(hard_skills[:6]) or "chuyên môn phù hợp"
    fallback_summary = (
        f"Ứng viên có nền tảng về {skills_preview}, tinh thần trách nhiệm cao và sẵn sàng đóng góp vào vị trí {job_title or 'mục tiêu'}."
    )
    fallback_cover = (
        f"Kính gửi Ban Tuyển dụng {company_name or 'Quý công ty'},\n\n"
        f"Tôi là {full_name}, rất quan tâm đến vị trí {job_title or 'đang tuyển'}. "
        f"Với kiến thức và kinh nghiệm thực tế về {skills_preview}, tôi tin mình có thể nhanh chóng hòa nhập và tạo giá trị cho đội ngũ.\n\n"
        f"Rất mong có cơ hội trao đổi thêm trong buổi phỏng vấn.\nTrân trọng,\n{full_name}"
    )

    if _has_gemini():
        job_ctx = (
            f"\nCÔNG VIỆC MỤC TIÊU:\n- Vị trí: {job_title}\n- Công ty: {company_name}\n"
            f"- Kỹ năng yêu cầu: {', '.join(job_data.get('required_skills') or [])}\n"
            f"- Mô tả: {str(job_data.get('description') or '')[:1200]}"
            if job_data
            else ""
        )
        safe_summary = mask_pii_for_llm(summary[:600])
        prompt = f"""
        Bạn là Chuyên gia Tư vấn CV chuẩn ATS (như LinkedIn Career Coach & TopCV AI Review).
        Hãy phân tích hồ sơ CV sau bằng tiếng Việt (thông tin định danh cá nhân đã được che) và trả về JSON:

        CV ỨNG VIÊN:
        - Tóm tắt hiện tại: {safe_summary}
        - Kỹ năng chuyên môn: {', '.join(hard_skills)}
        - Kỹ năng mềm: {', '.join(soft_skills)}
        - Số mục kinh nghiệm: {len(experience)} | Học vấn: {len(education)}
        {job_ctx}

        Trả về duy nhất 1 JSON object hợp lệ:
        {{
            "ats_score": integer (0-100),
            "strengths": [string] (3 điểm mạnh cụ thể),
            "weaknesses": [string] (2-4 điểm cần cải thiện),
            "suggested_summary": string (viết lại phần Tóm tắt chuyên nghiệp, súc tích 2-3 câu),
            "suggested_cover_letter": string (viết thư ứng tuyển tự nhiên, chân thành bằng tiếng Việt 3 đoạn ngắn),
            "missing_keywords": [string] (từ khóa quan trọng còn thiếu nếu có JD)
        }}
        """
        ai_res = await _call_gemini_json(prompt)
        if ai_res:
            return {
                "ats_score": int(min(100, max(0, ai_res.get("ats_score", ats_score)))),
                "strengths": (ai_res.get("strengths") or strengths)[:4],
                "weaknesses": (ai_res.get("weaknesses") or weaknesses)[:4],
                "suggested_summary": ai_res.get("suggested_summary") or fallback_summary,
                "suggested_cover_letter": ai_res.get("suggested_cover_letter") or fallback_cover,
                "missing_keywords": ai_res.get("missing_keywords") or missing_keywords,
                "model_version": f"gemini:{ai_res.get('_model_version', settings.GEMINI_MODEL)}",
            }

    return {
        "ats_score": min(100, ats_score),
        "strengths": strengths or ["Hồ sơ đã có cấu trúc cơ bản hợp lệ."],
        "weaknesses": weaknesses or ["Nên bổ sung số liệu thành tích cụ thể trong từng dự án."],
        "suggested_summary": fallback_summary,
        "suggested_cover_letter": fallback_cover,
        "missing_keywords": missing_keywords,
        "model_version": "heuristic_ats_reviewer_v1",
    }


async def draft_job_description_with_ai(
    title: str,
    industry: Optional[str] = None,
    experience_level: str = "mid",
    keywords: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Recruiter Copilot: Auto-generate a complete, professional JD from just a title and optional keywords."""
    clean_title = title.strip()
    kw_list = [k.strip() for k in (keywords or []) if k.strip()]

    fallback = {
        "title": clean_title,
        "description": (
            f"- Tham gia xây dựng, vận hành và tối ưu các nghiệp vụ thuộc vị trí {clean_title}.\n"
            f"- Phối hợp chặt chẽ với các bộ phận liên quan để đảm bảo tiến độ và chất lượng công việc.\n"
            f"- Chủ động đề xuất giải pháp cải tiến quy trình và nâng cao hiệu suất đội ngũ."
        ),
        "requirements": (
            f"- Có kinh nghiệm làm việc thực tế ở cấp bậc {experience_level} cho vị trí {clean_title}.\n"
            f"- Nắm vững các kỹ năng chuyên môn cốt lõi"
            + (f": {', '.join(kw_list)}." if kw_list else " thuộc lĩnh vực liên quan.")
            + "\n- Tư duy giải quyết vấn đề tốt, giao tiếp rõ ràng và tinh thần trách nhiệm cao."
        ),
        "benefits": (
            "- Mức lương cạnh tranh theo năng lực + thưởng hiệu suất.\n"
            "- Đầy đủ chế độ BHXH, BHYT, nghỉ phép năm và khám sức khỏe định kỳ.\n"
            "- Môi trường làm việc năng động, cơ hội đào tạo và thăng tiến rõ ràng."
        ),
        "required_skills": kw_list[:8] if kw_list else ["Giao tiếp", "Làm việc nhóm", "Giải quyết vấn đề"],
        "preferred_skills": ["Tiếng Anh", "Quản lý thời gian"],
        "model_version": "heuristic_jd_drafter_v1",
    }

    if _has_gemini():
        prompt = f"""
        Bạn là Chuyên gia Tuyển dụng (giống Toppy AI của TopCV).
        Hãy soạn thảo một Tin tuyển dụng (JD) chuyên nghiệp bằng tiếng Việt cho:
        - Chức danh: {clean_title}
        - Ngành nghề: {industry or 'Đa ngành'}
        - Cấp bậc: {experience_level}
        - Từ khóa mong muốn: {', '.join(kw_list) if kw_list else 'Không giới hạn'}

        Trả về duy nhất 1 JSON object hợp lệ:
        {{
            "title": string,
            "description": string (4-5 gạch đầu dòng mô tả trách nhiệm rõ ràng),
            "requirements": string (4-5 gạch đầu dòng yêu cầu ứng viên thực tế),
            "benefits": string (3-4 gạch đầu dòng quyền lợi hấp dẫn),
            "required_skills": [string] (5-8 kỹ năng cốt lõi),
            "preferred_skills": [string] (2-4 kỹ năng ưu tiên)
        }}
        """
        ai_res = await _call_gemini_json(prompt)
        if ai_res:
            return {
                "title": ai_res.get("title") or clean_title,
                "description": ai_res.get("description") or fallback["description"],
                "requirements": ai_res.get("requirements") or fallback["requirements"],
                "benefits": ai_res.get("benefits") or fallback["benefits"],
                "required_skills": (ai_res.get("required_skills") or fallback["required_skills"])[:10],
                "preferred_skills": (ai_res.get("preferred_skills") or fallback["preferred_skills"])[:6],
                "model_version": f"gemini:{ai_res.get('_model_version', settings.GEMINI_MODEL)}",
            }

    return fallback


async def generate_interview_guide_with_ai(
    cv_parsed: Dict[str, Any],
    job_data: Dict[str, Any],
    match_breakdown: Dict[str, Any],
) -> Dict[str, Any]:
    """Recruiter Copilot: Summarize candidate strengths/risks and generate targeted interview questions."""
    candidate_name = cv_parsed.get("full_name") or "Ứng viên"
    job_title = job_data.get("title") or "Vị trí tuyển dụng"
    matched = match_breakdown.get("matched_skills") or []
    missing = match_breakdown.get("missing_required_skills") or []
    score = match_breakdown.get("overall_score") or 0

    strengths = [
        f"Đáp ứng {len(matched)} kỹ năng cốt lõi: {', '.join(matched[:5])}." if matched else "Hồ sơ có nền tảng phù hợp để trao đổi thêm.",
        f"Điểm tương thích tổng thể đạt {round(float(score))}% theo hệ thống Hybrid AI.",
    ]
    risks = [
        f"Cần kiểm chứng kỹ năng đang thiếu trên CV: {', '.join(missing[:4])}." if missing else "Chưa phát hiện lỗ hổng kỹ năng bắt buộc lớn.",
    ]
    questions = [
        f"Bạn hãy chia sẻ một dự án/công việc thực tế tiêu biểu nhất liên quan đến {matched[0] if matched else job_title}?",
        f"Trong JD có yêu cầu về {missing[0] if missing else 'xử lý áp lực công việc'}, bạn đã từng tiếp cận hoặc có kế hoạch bổ sung kỹ năng này như thế nào?",
        "Nếu gặp tình huống phát sinh ngoài kế hoạch khiến tiến độ bị chậm, bạn sẽ ưu tiên xử lý ra sao?",
        "Điều gì khiến bạn quan tâm nhất khi ứng tuyển vào vị trí này và kỳ vọng trong 6 tháng đầu của bạn là gì?",
    ]

    if _has_gemini():
        prompt = f"""
        Bạn là Giám đốc Tuyển dụng (Hiring Manager) sử dụng AI Copilot.
        Hãy phân tích hồ sơ ứng viên "{candidate_name}" ứng tuyển vị trí "{job_title}" (Điểm khớp: {score}%):
        - Kỹ năng đã khớp: {', '.join(matched)}
        - Kỹ năng còn thiếu: {', '.join(missing)}
        - Tóm tắt CV: {str(cv_parsed.get('summary') or '')[:600]}

        Trả về duy nhất 1 JSON object hợp lệ:
        {{
            "executive_summary": string (2 câu nhận xét khách quan về mức độ phù hợp),
            "strengths": [string] (2-3 điểm mạnh),
            "risks_to_verify": [string] (2-3 điểm cần kiểm chứng khi phỏng vấn),
            "interview_questions": [string] (5 câu hỏi phỏng vấn chuyên môn sắc bén bằng tiếng Việt)
        }}
        """
        ai_res = await _call_gemini_json(prompt)
        if ai_res:
            return {
                "executive_summary": ai_res.get("executive_summary") or f"{candidate_name} đạt {round(float(score))}% mức độ phù hợp cho vị trí {job_title}.",
                "strengths": (ai_res.get("strengths") or strengths)[:4],
                "risks_to_verify": (ai_res.get("risks_to_verify") or risks)[:4],
                "interview_questions": (ai_res.get("interview_questions") or questions)[:7],
                "model_version": f"gemini:{ai_res.get('_model_version', settings.GEMINI_MODEL)}",
            }

    return {
        "executive_summary": f"{candidate_name} đạt {round(float(score))}% mức độ phù hợp cho vị trí {job_title}.",
        "strengths": strengths,
        "risks_to_verify": risks,
        "interview_questions": questions,
        "model_version": "heuristic_interview_copilot_v1",
    }


async def evaluate_mock_interview_answer(
    job_title: str,
    question: str,
    answer: str,
    cv_skills: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """AI Mock Interview Evaluator: scores candidate answer (0-100) with STAR feedback."""
    clean_ans = (answer or "").strip()
    words = clean_ans.split()
    skills_list = cv_skills or []

    # Deterministic STAR-method baseline
    score = 45
    strengths: List[str] = []
    improvements: List[str] = []

    if len(words) >= 35:
        score += 20
        strengths.append("Câu trả lời có độ dài hợp lý, diễn đạt mạch lạc có bối cảnh rõ ràng.")
    else:
        improvements.append("Nên mở rộng câu trả lời theo mô hình STAR (Tình huống - Nhiệm vụ - Hành động - Kết quả).")

    matched_terms = [s for s in skills_list if s.lower() in clean_ans.lower()]
    if matched_terms:
        score += min(20, len(matched_terms) * 7)
        strengths.append(f"Đã lồng ghép được từ khóa chuyên môn thực tế: {', '.join(matched_terms[:4])}.")
    else:
        improvements.append("Hãy nêu rõ công cụ, kỹ năng hoặc số liệu kết quả cụ thể bạn đã trực tiếp thực hiện.")

    if any(ch.isdigit() for ch in clean_ans):
        score += 10
        strengths.append("Có dẫn chứng số liệu định lượng giúp tăng độ thuyết phục.")
    else:
        improvements.append("Bổ sung con số đo lường kết quả (ví dụ: giảm 30% thời gian, tăng 15% doanh số).")

    score = min(98, max(20, score))
    sample_answer = (
        f"Trong vai trò liên quan đến {job_title}, tôi từng đối mặt với một bài toán cụ thể [Situation/Task]. "
        f"Tôi đã trực tiếp áp dụng {', '.join(skills_list[:2]) or 'quy trình chuẩn'} để giải quyết [Action], "
        f"giúp cải thiện hiệu suất khoảng 20–30% trong vòng 2 tháng [Result]."
    )

    if _has_gemini():
        prompt = f"""
        Bạn là Giám khảo Phỏng vấn AI (Mock Interview Coach) cho vị trí "{job_title}".
        Câu hỏi: "{question}"
        Câu trả lời của ứng viên: "{clean_ans[:2000]}"
        Kỹ năng trên CV: {', '.join(skills_list[:8])}

        Hãy chấm điểm và góp ý bằng tiếng Việt, trả về duy nhất JSON:
        {{
            "score": integer (0-100),
            "strengths": [string] (2 điểm tốt),
            "improvements": [string] (2-3 điểm cần cải thiện theo mô hình STAR),
            "sample_better_answer": string (1 đoạn trả lời mẫu hay hơn, tự nhiên 3-4 câu)
        }}
        """
        ai_res = await _call_gemini_json(prompt)
        if ai_res:
            return {
                "score": int(ai_res.get("score") or score),
                "strengths": (ai_res.get("strengths") or strengths)[:3],
                "improvements": (ai_res.get("improvements") or improvements)[:3],
                "sample_better_answer": ai_res.get("sample_better_answer") or sample_answer,
                "model_version": f"gemini:{ai_res.get('_model_version', settings.GEMINI_MODEL)}",
            }

    return {
        "score": score,
        "strengths": strengths or ["Đã hoàn thành câu trả lời đúng trọng tâm câu hỏi."],
        "improvements": improvements or ["Có thể nhấn mạnh thêm kết quả định lượng cuối cùng."],
        "sample_better_answer": sample_answer,
        "model_version": "heuristic_star_evaluator_v1",
    }
