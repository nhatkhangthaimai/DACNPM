export type UserRole = 'user' | 'candidate' | 'recruiter' | 'admin';

export interface User {
  id: string;
  email: string;
  fullName: string;
  phone?: string;
  role: UserRole;
  isActive: boolean;
  isVerified: boolean;
  companyId?: string;
  companyName?: string;
  createdAt: string;
}

export interface CandidateProfile {
  id: string;
  userId: string;
  title: string;
  bio: string;
  location: string;
  yearsOfExperience: number;
  expectedSalary?: number;
  githubUrl?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
}

export interface Company {
  id: string;
  name: string;
  slug: string;
  logoUrl?: string;
  website?: string;
  industry: string;
  companySize: string;
  address: string;
  description: string;
  status: 'pending' | 'approved' | 'rejected';
  verificationStatus?: 'unverified' | 'pending_verification' | 'verified' | 'rejected';
  taxId?: string;
  avgRating?: number;
  reviewCount?: number;
}

export interface CompanyReview {
  id: string;
  companyId: string;
  reviewerName: string;
  rating: number;
  title: string;
  pros: string;
  cons?: string;
  createdAt: string;
}

export type JobType = 'full_time' | 'part_time' | 'remote' | 'hybrid' | 'internship';
export type JobStatus = 'draft' | 'pending_approval' | 'published' | 'closed' | 'rejected';
export type ExperienceLevel = 'entry' | 'junior' | 'mid' | 'senior' | 'lead';

export interface Job {
  id: string;
  companyId: string;
  companyName: string;
  companyLogo?: string;
  title: string;
  description: string;
  requirements: string;
  benefits?: string;
  jobType: JobType;
  location: string;
  salaryMin?: number;
  salaryMax?: number;
  currency: string;
  experienceLevel: ExperienceLevel;
  status: JobStatus;
  requiredSkills: string[];
  preferredSkills: string[];
  createdAt: string;
  rejectionReason?: string;
}

export interface EducationItem {
  institution: string;
  degree?: string;
  fieldOfStudy?: string;
  startDate?: string;
  endDate?: string;
  gpa?: string;
}

export interface ExperienceItem {
  companyName: string;
  jobTitle: string;
  startDate?: string;
  endDate?: string;
  isCurrent: boolean;
  description?: string;
}

export interface CVExtractedData {
  fullName?: string;
  email?: string;
  phone?: string;
  address?: string;
  summary?: string;
  yearsOfExperience?: number;
  hardSkills: string[];
  softSkills: string[];
  education: EducationItem[];
  experience: ExperienceItem[];
  projects?: any[];
  certifications: string[];
  languages: string[];
  missingFields: string[];
}

export interface CV {
  id: string;
  candidateId: string;
  fileName: string;
  fileUrl: string;
  fileSize: number;
  isPrimary: boolean;
  extractionStatus: 'pending' | 'processing' | 'completed' | 'failed' | 'extraction_failed';
  extractionError?: string;
  contentValidated?: boolean;
  userConfirmed?: boolean;
  parsedData?: CVExtractedData;
  createdAt: string;
}

export type ApplicationStatus = 
  | 'submitted'
  | 'reviewing'
  | 'shortlisted'
  | 'interviewed'
  | 'offered'
  | 'rejected'
  | 'withdrawn';

export interface MatchScoreBreakdown {
  overallScore: number; // 0 - 100
  hardSkillsScore: number;
  semanticScore: number;
  experienceScore: number;
  matchedSkills: string[];
  missingRequiredSkills: string[];
  missingPreferredSkills: string[];
  aiExplanation: string;
  recommendations: string[];
}

export interface Application {
  id: string;
  jobId: string;
  jobTitle: string;
  companyName: string;
  candidateId: string;
  candidateName: string;
  candidateEmail: string;
  cvId: string;
  status: ApplicationStatus;
  coverLetter?: string;
  internalNotes?: string;
  interviewTime?: string;
  interviewLocation?: string;
  matchScore?: number;
  matchBreakdown?: MatchScoreBreakdown;
  createdAt: string;
}

export interface InAppNotification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: string;
  link?: string;
  isRead: boolean;
  createdAt: string;
}

export interface AdminStats {
  totalUsers: number;
  candidateCount: number;
  recruiterCount: number;
  totalCompanies: number;
  verifiedCompanies: number;
  totalJobs: number;
  publishedJobs: number;
  pendingJobs: number;
  totalCvs: number;
  completedCvs: number;
  cvSuccessRate: number;
  totalMatches: number;
  totalApplications: number;
  pendingReports: number;
}

export interface AuditLogItem {
  id: string;
  action: string;
  userId?: string;
  userEmail: string;
  targetType?: string;
  targetId?: string;
  details: Record<string, any>;
  ipAddress: string;
  createdAt: string;
}

export interface JobReportItem {
  id: string;
  jobId: string;
  jobTitle: string;
  companyName: string;
  reporterId?: string;
  reason: string;
  details?: string;
  status: string;
  actionTaken?: string;
  createdAt: string;
}

export interface UrlExtractedJob {
  sourceUrl: string;
  sourceTitle?: string;
  title: string;
  companyName?: string;
  location: string;
  jobType: JobType;
  salaryMin?: number;
  salaryMax?: number;
  experienceLevel: ExperienceLevel;
  description: string;
  requirements: string;
  benefits: string;
  requiredSkills: string[];
  preferredSkills: string[];
  extractionMethod: string;
}

export interface CVAIReview {
  cvId: string;
  jobId?: string;
  atsScore: number;
  strengths: string[];
  weaknesses: string[];
  suggestedSummary: string;
  suggestedCoverLetter: string;
  missingKeywords: string[];
  modelVersion: string;
}

export interface JobAIDraft {
  title: string;
  description: string;
  requirements: string;
  benefits: string;
  requiredSkills: string[];
  preferredSkills: string[];
  modelVersion: string;
}

export interface InterviewGuide {
  applicationId: string;
  executiveSummary: string;
  strengths: string[];
  risksToVerify: string[];
  interviewQuestions: string[];
  modelVersion: string;
}
