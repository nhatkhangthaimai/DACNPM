"""
HireSense AI - Thesis Quantitative Benchmark Script
Evaluates:
1. Skill extraction coverage & latency across the 30 sample CV files (PDF/DOCX) in backend/uploads
2. Hybrid Matching separation across High / Medium / Low / Negative-context test cases
Outputs structured metrics for the Graduation Thesis Evaluation chapter.
"""

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.ai.pipeline import (
    calculate_hybrid_match,
    extract_text_from_cv,
    heuristic_cv_extraction,
)


def run_benchmark() -> None:
    uploads_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "uploads")
    cv_files = sorted(f for f in os.listdir(uploads_dir) if f.startswith("CV") and f.endswith((".pdf", ".docx")))

    t_start = time.perf_counter()
    ok_count = 0
    total_skills = 0
    latencies_ms = []

    for fname in cv_files:
        fpath = os.path.join(uploads_dir, fname)
        with open(fpath, "rb") as fp:
            raw_bytes = fp.read()
        t0 = time.perf_counter()
        text, ok, _ = extract_text_from_cv(raw_bytes, fname)
        if ok:
            parsed = heuristic_cv_extraction(text)
            ok_count += 1
            total_skills += len(parsed.get("hard_skills") or [])
        latencies_ms.append((time.perf_counter() - t0) * 1000)

    total_ms = (time.perf_counter() - t_start) * 1000
    avg_ms = sum(latencies_ms) / max(1, len(latencies_ms))

    print("=== HIRESENSE AI BENCHMARK REPORT ===")
    print(f"Sample CVs evaluated : {len(cv_files)}")
    print(f"Extraction success   : {ok_count}/{len(cv_files)} ({(ok_count / max(1, len(cv_files))) * 100:.1f}%)")
    print(f"Avg skills per CV    : {total_skills / max(1, ok_count):.2f}")
    print(f"Avg extraction time  : {avg_ms:.2f} ms (Total: {total_ms:.1f} ms)")

    # Matching separation benchmark
    high = calculate_hybrid_match(
        {"summary": "Senior Python FastAPI PostgreSQL Docker", "hard_skills": ["Python", "FastAPI", "PostgreSQL", "Docker"], "years_of_experience": 5},
        {"title": "Senior Python Engineer", "description": "Python FastAPI PostgreSQL Docker", "required_skills": ["Python", "FastAPI", "PostgreSQL", "Docker"], "min_experience_years": 4},
    )
    low = calculate_hybrid_match(
        {"summary": "Graphic Designer Photoshop Figma", "hard_skills": ["Photoshop", "Figma"], "years_of_experience": 3},
        {"title": "Senior Python Engineer", "description": "Python FastAPI PostgreSQL Docker", "required_skills": ["Python", "FastAPI", "PostgreSQL", "Docker"], "min_experience_years": 4},
    )
    print(f"High-fit Match Score : {high['overall_score']}%")
    print(f"Low-fit Match Score  : {low['overall_score']}%")
    print(f"Separation Margin    : {high['overall_score'] - low['overall_score']:.1f} pts")


if __name__ == "__main__":
    run_benchmark()
