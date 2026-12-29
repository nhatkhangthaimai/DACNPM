from typing import Optional, List, Dict, Any
from datetime import datetime
from pydantic import BaseModel, ConfigDict, EmailStr


# ================= AUTH SCHEMAS =================
class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"
    role: str
    user_id: str
    full_name: str
    email: str


class TokenPayload(BaseModel):
    sub: Optional[str] = None
    role: Optional[str] = None
    exp: Optional[int] = None


class LoginRequest(BaseModel):
    email: str
    password: str


class RegisterCandidateRequest(BaseModel):
    email: EmailStr
    password: str
    full_name: str
    phone: Optional[str] = None
    title: Optional[str] = None


class RegisterUserRequest(BaseModel):
    email: EmailStr
    password: str
    full_name: str
    phone: Optional[str] = None


class RegisterRecruiterRequest(BaseModel):
    email: EmailStr
    password: str
    full_name: str
    phone: Optional[str] = None
    company_name: str
    company_website: Optional[str] = None
    company_industry: Optional[str] = None


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str


class GenericMessageResponse(BaseModel):
    message: str
    status: str = "success"


# ================= USER SCHEMAS =================
class UserResponse(BaseModel):
    id: str
    email: str
    full_name: str
    phone: Optional[str] = None
    role: str
    is_active: bool
    is_verified: bool
    company_id: Optional[str] = None
    company_name: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class CandidateProfileResponse(BaseModel):
    id: str
    user_id: str
    full_name: Optional[str] = None
    phone: Optional[str] = None
    title: Optional[str] = None
    bio: Optional[str] = None
    location: Optional[str] = None
    years_of_experience: float = 0.0
    expected_salary: Optional[int] = None
    github_url: Optional[str] = None
    linkedin_url: Optional[str] = None
    portfolio_url: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class CandidateProfileUpdate(BaseModel):
    full_name: Optional[str] = None
    phone: Optional[str] = None
    title: Optional[str] = None
    bio: Optional[str] = None
    location: Optional[str] = None
    years_of_experience: Optional[float] = None
    expected_salary: Optional[int] = None
    github_url: Optional[str] = None
    linkedin_url: Optional[str] = None
    portfolio_url: Optional[str] = None


# ================= COMPANY SCHEMAS =================
class CompanyBase(BaseModel):
    name: str
    website: Optional[str] = None
    industry: Optional[str] = None
    company_size: Optional[str] = None
    address: Optional[str] = None
    description: Optional[str] = None


class CompanyCreate(CompanyBase):
    pass


class CompanyResponse(CompanyBase):
    id: str
    slug: str
    logo_url: Optional[str] = None
    status: str
    verification_status: Optional[str] = "unverified"
    tax_id: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class CompanyReviewCreate(BaseModel):
    rating: int  # 1..5
    title: str
    pros: str
    cons: Optional[str] = None


class CompanyReviewResponse(BaseModel):
    id: str
    company_id: str
    reviewer_name: str
    rating: int
    title: str
    pros: str
    cons: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class CompanyDetailResponse(CompanyResponse):
    avg_rating: float = 0.0
    review_count: int = 0


# ================= SKILL SCHEMAS =================
class SkillItem(BaseModel):
    name: str
    category: str = "hard"
    proficiency: Optional[str] = None


# ================= JOB SCHEMAS =================
class JobCreate(BaseModel):
    company_id: Optional[str] = None
    title: str
    description: str
    requirements: str
    benefits: Optional[str] = None
    job_type: str = "full_time"  # full_time, part_time, remote, hybrid, internship
    location: str
    salary_min: Optional[int] = None
    salary_max: Optional[int] = None
    currency: str = "VND"
    experience_level: str = "mid"
    required_skills: List[str] = []
    preferred_skills: List[str] = []


class JobUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    requirements: Optional[str] = None
    benefits: Optional[str] = None
    job_type: Optional[str] = None
    location: Optional[str] = None
    salary_min: Optional[int] = None
    salary_max: Optional[int] = None
    experience_level: Optional[str] = None
    status: Optional[str] = None
    required_skills: Optional[List[str]] = None
    preferred_skills: Optional[List[str]] = None


class JobResponse(BaseModel):
    id: str
    company_id: str
    company_name: Optional[str] = None
    company_logo: Optional[str] = None
    title: str
    description: str
    requirements: str
    benefits: Optional[str] = None
    job_type: str
    location: str
    salary_min: Optional[int] = None
    salary_max: Optional[int] = None
    currency: str
    experience_level: str
    status: str
    required_skills: List[str] = []
    preferred_skills: List[str] = []
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


# ================= CV SCHEMAS =================
class EducationItem(BaseModel):
    institution: Optional[str] = "Đang cập nhật"
    degree: Optional[str] = None
    field_of_study: Optional[str] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    gpa: Optional[str] = None


class ExperienceItem(BaseModel):
    company_name: Optional[str] = "Đang cập nhật"
    job_title: Optional[str] = "Chuyên viên"
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    is_current: bool = False
    description: Optional[str] = None


class CVExtractedData(BaseModel):
    full_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    address: Optional[str] = None
    summary: Optional[str] = None
    hard_skills: List[str] = []
    soft_skills: List[str] = []
    education: List[EducationItem] = []
    experience: List[ExperienceItem] = []
    projects: List[Dict[str, Any]] = []
    certifications: List[str] = []
    languages: List[str] = []
    missing_fields: List[str] = []


class CVResponse(BaseModel):
    id: str
    candidate_id: str
    file_name: str
    file_url: str
    file_size: int
    is_primary: bool
    extraction_status: str
    extraction_error: Optional[str] = None
    content_validated: bool = False
    parsed_data: Optional[CVExtractedData] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class MatchBlockedResponse(BaseModel):
    status: str = "blocked"
    error_code: str
    message: str
    match_score: Optional[float] = None


# ================= APPLICATION & MATCHING SCHEMAS =================
class ApplicationCreate(BaseModel):
    job_id: str
    cv_id: str
    cover_letter: Optional[str] = None


class ApplicationStatusUpdate(BaseModel):
    status: str  # submitted, reviewing, shortlisted, interviewed, offered, rejected, withdrawn
    internal_notes: Optional[str] = None


class InterviewScheduleRequest(BaseModel):
    scheduled_at: datetime
    mode: str = "online"  # online | offline
    location_or_link: str
    note: Optional[str] = None


class MatchScoreBreakdown(BaseModel):
    overall_score: float  # 0 to 100
    hard_skills_score: float
    semantic_score: float
    experience_score: float
    matched_skills: List[str] = []
    missing_required_skills: List[str] = []
    missing_preferred_skills: List[str] = []
    ai_explanation: str
    recommendations: List[str] = []


class ApplicationResponse(BaseModel):
    id: str
    job_id: str
    job_title: Optional[str] = None
    company_name: Optional[str] = None
    candidate_id: str
    candidate_name: Optional[str] = None
    candidate_email: Optional[str] = None
    cv_id: str
    status: str
    cover_letter: Optional[str] = None
    internal_notes: Optional[str] = None
    interview_time: Optional[datetime] = None
    interview_location: Optional[str] = None
    match_score: Optional[float] = None
    match_breakdown: Optional[MatchScoreBreakdown] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class MatchRequest(BaseModel):
    job_id: str
    cv_id: str


class UrlQueryRequest(BaseModel):
    url: str


class UrlQueryResponse(BaseModel):
    source_url: str
    source_title: Optional[str] = None
    title: str
    company_name: Optional[str] = None
    location: str = "TP.HCM"
    job_type: str = "full_time"
    salary_min: Optional[int] = None
    salary_max: Optional[int] = None
    experience_level: str = "mid"
    description: str
    requirements: str
    benefits: str = ""
    required_skills: List[str] = []
    preferred_skills: List[str] = []
    extraction_method: str = "gemini_ai"


class CVAIReviewRequest(BaseModel):
    job_id: Optional[str] = None


class CVAIReviewResponse(BaseModel):
    cv_id: str
    job_id: Optional[str] = None
    ats_score: int
    strengths: List[str] = []
    weaknesses: List[str] = []
    suggested_summary: str
    suggested_cover_letter: str
    missing_keywords: List[str] = []
    model_version: str


class JobAIDraftRequest(BaseModel):
    title: str
    industry: Optional[str] = None
    experience_level: str = "mid"
    keywords: List[str] = []


class JobAIDraftResponse(BaseModel):
    title: str
    description: str
    requirements: str
    benefits: str
    required_skills: List[str] = []
    preferred_skills: List[str] = []
    model_version: str


class InterviewGuideResponse(BaseModel):
    application_id: str
    executive_summary: str
    strengths: List[str] = []
    risks_to_verify: List[str] = []
    interview_questions: List[str] = []
    model_version: str
