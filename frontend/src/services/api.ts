import axios from 'axios';
import {
  AdminStats,
  Application,
  AuditLogItem,
  CandidateProfile,
  Company,
  CV,
  CVAIReview,
  InAppNotification,
  InterviewGuide,
  Job,
  JobAIDraft,
  JobReportItem,
  MatchScoreBreakdown,
  UrlExtractedJob,
  User,
} from '../types';
import { INITIAL_APPLICATIONS, INITIAL_COMPANIES, INITIAL_CVS, INITIAL_JOBS } from './mockData';

const rawApiUrl = (import.meta.env.VITE_API_URL || '').trim();
export const API_BASE_URL =
  rawApiUrl && rawApiUrl.startsWith('https://')
    ? rawApiUrl.endsWith('/api/v1')
      ? rawApiUrl
      : `${rawApiUrl.replace(/\/+$/, '')}/api/v1`
    : '/api/v1';

export const BACKEND_ORIGIN = API_BASE_URL.startsWith('https://')
  ? API_BASE_URL.replace(/\/api\/v1$/, '')
  : '';

export const BACKEND_HEALTH_URL = BACKEND_ORIGIN ? `${BACKEND_ORIGIN}/health` : '/health';

export const resolveMediaUrl = (url?: string | null): string | undefined => {
  if (!url) return undefined;
  if (/^(https?:|blob:|data:)/i.test(url)) return url;
  if (BACKEND_ORIGIN && url.startsWith('/')) {
    return `${BACKEND_ORIGIN}${url}`;
  }
  return url;
};

let warmupPromise: Promise<void> | null = null;

/** Wake up remote free-tier backend (e.g. Render spin-down) early while user reads/types. */
export const warmupBackend = (): Promise<void> => {
  if (!warmupPromise) {
    warmupPromise = axios
      .get(BACKEND_HEALTH_URL, { timeout: 65000 })
      .then(() => undefined)
      .catch(() => {
        warmupPromise = null;
      });
  }
  return warmupPromise;
};

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 65000, // Allow cold-start + AI extraction pipeline
});

apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('hiresense_token');
  // Never send synthetic demo tokens (jwt_*) to backend JWT verification
  if (token && !token.startsWith('jwt_')) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const token = localStorage.getItem('hiresense_token') || '';
    if (error?.response?.status === 401 && token && !token.startsWith('jwt_')) {
      localStorage.removeItem('hiresense_token');
      localStorage.removeItem('hiresense_user');
      localStorage.removeItem('hiresense_demo_mode');
      window.dispatchEvent(new CustomEvent('hiresense:auth-expired'));
    }
    return Promise.reject(error);
  }
);

// Helper: check if running in offline/sandbox demo session (synthetic token, not a real backend JWT)
const isDemoSession = (): boolean => {
  const token = localStorage.getItem('hiresense_token') || '';
  return localStorage.getItem('hiresense_demo_mode') === 'true' || token.startsWith('jwt_');
};

const getCurrentStoredUser = (): Partial<User> | null => {
  try {
    const raw = localStorage.getItem('hiresense_user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

// Local persistence helpers
const getStored = <T>(key: string, fallback: T): T => {
  const val = localStorage.getItem(key);
  if (!val) {
    return fallback;
  }
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
};

const setStored = <T>(key: string, val: T): void => {
  localStorage.setItem(key, JSON.stringify(val));
};

// Skill synonym alignment with backend pipeline.py
const CLIENT_SYNONYM_MAP: Record<string, string> = {
  reactjs: 'react',
  'react.js': 'react',
  react: 'react',
  nodejs: 'nodejs',
  'node.js': 'nodejs',
  node: 'nodejs',
  postgres: 'postgresql',
  psql: 'postgresql',
  postgresql: 'postgresql',
  js: 'javascript',
  javascript: 'javascript',
  ts: 'typescript',
  typescript: 'typescript',
  vuejs: 'vue',
  'vue.js': 'vue',
  vue: 'vue',
  k8s: 'kubernetes',
  kubernetes: 'kubernetes',
  golang: 'go',
  go: 'go',
  dotnet: '.net',
  '.net': '.net',
  ml: 'machine learning',
  'machine learning': 'machine learning',
  ai: 'artificial intelligence',
  'fast-api': 'fastapi',
  fastapi: 'fastapi',
  python3: 'python',
  python: 'python',
  'search engine optimization': 'seo',
  seo: 'seo',
  ga4: 'google analytics',
  'google analytics': 'google analytics',
  'kế toán': 'kế toán tổng hợp',
  'kế toán tổng hợp': 'kế toán tổng hợp',
  'general accountant': 'kế toán tổng hợp',
  'báo cáo tài chính': 'báo cáo tài chính',
  'financial reporting': 'báo cáo tài chính',
  'ui design': 'ui/ux',
  'ux design': 'ui/ux',
  'ui/ux': 'ui/ux',
  'adobe photoshop': 'photoshop',
  photoshop: 'photoshop',
  'adobe illustrator': 'illustrator',
  illustrator: 'illustrator',
};

const normalizeClientSkill = (skill: string): string => {
  const cleaned = skill.trim().toLowerCase();
  return CLIENT_SYNONYM_MAP[cleaned] || cleaned;
};

export function mapServerCompany(raw: any): Company {
  if (!raw) return raw;
  return {
    id: raw.id,
    name: raw.name || '',
    slug: raw.slug || '',
    logoUrl: resolveMediaUrl(raw.logo_url || raw.logoUrl),
    website: raw.website,
    industry: raw.industry || 'Công nghệ',
    companySize: raw.company_size || raw.companySize || '50-100',
    address: raw.address || 'Việt Nam',
    description: raw.description || '',
    status: raw.status || 'approved',
    verificationStatus: raw.verification_status || raw.verificationStatus || 'unverified',
    taxId: raw.tax_id || raw.taxId,
  };
}

export function mapServerJob(raw: any): Job {
  if (!raw) return raw;
  return {
    id: raw.id,
    companyId: raw.company_id || raw.companyId || 'comp-1',
    companyName: raw.company_name || raw.companyName || 'Đối tác',
    companyLogo: resolveMediaUrl(raw.company_logo || raw.companyLogo),
    title: raw.title || '',
    description: raw.description || '',
    requirements: raw.requirements || '',
    benefits: raw.benefits || '',
    jobType: raw.job_type || raw.jobType || 'full_time',
    location: raw.location || 'TP.HCM',
    salaryMin: raw.salary_min !== undefined ? raw.salary_min : raw.salaryMin,
    salaryMax: raw.salary_max !== undefined ? raw.salary_max : raw.salaryMax,
    currency: raw.currency || 'VND',
    experienceLevel: raw.experience_level || raw.experienceLevel || 'mid',
    status: raw.status || 'published',
    requiredSkills: Array.isArray(raw.required_skills)
      ? raw.required_skills
      : Array.isArray(raw.requiredSkills)
        ? raw.requiredSkills
        : [],
    preferredSkills: Array.isArray(raw.preferred_skills)
      ? raw.preferred_skills
      : Array.isArray(raw.preferredSkills)
        ? raw.preferredSkills
        : [],
    createdAt: raw.created_at || raw.createdAt || new Date().toISOString(),
  };
}

export function mapMatchBreakdown(raw: any): MatchScoreBreakdown {
  const d = raw || {};
  return {
    overallScore: Number(d.overallScore ?? d.overall_score ?? 0),
    hardSkillsScore: Number(d.hardSkillsScore ?? d.hard_skills_score ?? 0),
    semanticScore: Number(d.semanticScore ?? d.semantic_score ?? 0),
    experienceScore: Number(d.experienceScore ?? d.experience_score ?? 0),
    matchedSkills: Array.isArray(d.matchedSkills)
      ? d.matchedSkills
      : Array.isArray(d.matched_skills)
        ? d.matched_skills
        : [],
    missingRequiredSkills: Array.isArray(d.missingRequiredSkills)
      ? d.missingRequiredSkills
      : Array.isArray(d.missing_required_skills)
        ? d.missing_required_skills
        : [],
    missingPreferredSkills: Array.isArray(d.missingPreferredSkills)
      ? d.missingPreferredSkills
      : Array.isArray(d.missing_preferred_skills)
        ? d.missing_preferred_skills
        : [],
    aiExplanation: d.aiExplanation || d.ai_explanation || '',
    recommendations: Array.isArray(d.recommendations) ? d.recommendations : [],
  };
}

export function mapServerCV(raw: any): CV {
  if (!raw) return raw;
  const statusVal = raw.extraction_status || raw.extractionStatus || 'completed';
  const isFailed = statusVal === 'extraction_failed' || statusVal === 'failed';
  const parsed = raw.parsed_data || raw.parsedData;

  const normalizeEdu = (items: any[]) =>
    (items || []).map((e: any) => ({
      institution: e.institution || 'Đang cập nhật',
      degree: e.degree,
      fieldOfStudy: e.field_of_study || e.fieldOfStudy,
      startDate: e.start_date || e.startDate,
      endDate: e.end_date || e.endDate,
      gpa: e.gpa,
    }));

  const normalizeExp = (items: any[]) =>
    (items || []).map((x: any) => ({
      companyName: x.company_name || x.companyName || 'Đang cập nhật',
      jobTitle: x.job_title || x.jobTitle || 'Chuyên viên',
      startDate: x.start_date || x.startDate,
      endDate: x.end_date || x.endDate,
      isCurrent: Boolean(x.is_current ?? x.isCurrent),
      description: x.description,
    }));

  return {
    id: raw.id,
    candidateId: raw.candidate_id || raw.candidateId || 'user-cand-1',
    fileName: raw.file_name || raw.fileName || 'CV.pdf',
    fileUrl: resolveMediaUrl(raw.file_url || raw.fileUrl) || '',
    fileSize: raw.file_size || raw.fileSize || 0,
    isPrimary: raw.is_primary !== undefined ? raw.is_primary : Boolean(raw.isPrimary),
    extractionStatus: statusVal,
    extractionError: raw.extraction_error || raw.extractionError,
    contentValidated: raw.content_validated !== undefined ? raw.content_validated : Boolean(raw.contentValidated),
    userConfirmed: raw.user_confirmed !== undefined ? raw.user_confirmed : Boolean(raw.userConfirmed),
    parsedData:
      parsed && !parsed.error
        ? {
          fullName: parsed.full_name || parsed.fullName || '',
          email: parsed.email || '',
          phone: parsed.phone || '',
          address: parsed.address || '',
          summary: parsed.summary || '',
          yearsOfExperience: parsed.years_of_experience ?? parsed.yearsOfExperience ?? 0,
          education: normalizeEdu(parsed.education || []),
          experience: normalizeExp(parsed.experience || parsed.work_experience || []),
          hardSkills: Array.isArray(parsed.hard_skills)
            ? parsed.hard_skills
            : Array.isArray(parsed.hardSkills)
              ? parsed.hardSkills
              : [],
          softSkills: Array.isArray(parsed.soft_skills)
            ? parsed.soft_skills
            : Array.isArray(parsed.softSkills)
              ? parsed.softSkills
              : [],
          projects: parsed.projects || [],
          certifications: parsed.certifications || [],
          languages: parsed.languages || [],
          missingFields: parsed.missing_fields || parsed.missingFields || [],
        }
        : isFailed
          ? {
            fullName: 'Lỗi trích xuất',
            email: '',
            phone: '',
            address: '',
            summary: raw.extraction_error || raw.extractionError || 'Không thể đọc nội dung CV.',
            yearsOfExperience: 0,
            education: [],
            experience: [],
            hardSkills: [],
            softSkills: [],
            projects: [],
            certifications: [],
            languages: [],
            missingFields: [raw.extraction_error || raw.extractionError || 'Lỗi trích xuất'],
          }
          : undefined,
    createdAt: raw.created_at || raw.createdAt || new Date().toISOString(),
  };
}

export function mapServerApplication(raw: any): Application {
  const breakdownRaw = raw.match_breakdown || raw.matchBreakdown;
  return {
    id: raw.id,
    jobId: raw.job_id || raw.jobId,
    jobTitle: raw.job_title || raw.jobTitle || 'Vị trí tuyển dụng',
    companyName: raw.company_name || raw.companyName || 'Doanh nghiệp',
    candidateId: raw.candidate_id || raw.candidateId,
    candidateName: raw.candidate_name || raw.candidateName || 'Ứng viên',
    candidateEmail: raw.candidate_email || raw.candidateEmail || '',
    cvId: raw.cv_id || raw.cvId,
    status: raw.status || 'submitted',
    coverLetter: raw.cover_letter ?? raw.coverLetter,
    internalNotes: raw.internal_notes ?? raw.internalNotes,
    interviewTime: raw.interview_time ?? raw.interviewTime,
    interviewLocation: raw.interview_location ?? raw.interviewLocation,
    matchScore: raw.match_score !== undefined ? raw.match_score : raw.matchScore,
    matchBreakdown: breakdownRaw ? mapMatchBreakdown(breakdownRaw) : undefined,
    createdAt: raw.created_at || raw.createdAt || new Date().toISOString(),
  };
}

const cvStorageKey = (candidateId: string) => `hiresense_cvs_${candidateId}`;
const matchMemoryCache = new Map<string, MatchScoreBreakdown>();

export const apiService = {
  // ================= JOBS =================
  async getJobs(
    filters?: {
      search?: string;
      location?: string;
      jobType?: string;
      industry?: string;
      experienceLevel?: string;
      minSalary?: number;
      maxSalary?: number;
      sortBy?: string;
      companyId?: string;
      status?: string;
      limit?: number;
      skip?: number;
    },
    signal?: AbortSignal
  ): Promise<Job[]> {
    try {
      const params: Record<string, any> = {};
      if (filters?.search) params.search = filters.search;
      if (filters?.location && filters.location !== 'all') params.location = filters.location;
      if (filters?.jobType && filters.jobType !== 'all') params.job_type = filters.jobType;
      if (filters?.industry && filters.industry !== 'all') params.industry = filters.industry;
      if (filters?.experienceLevel && filters.experienceLevel !== 'all') params.experience_level = filters.experienceLevel;
      if (filters?.minSalary !== undefined) params.min_salary = filters.minSalary;
      if (filters?.maxSalary !== undefined) params.max_salary = filters.maxSalary;
      if (filters?.sortBy && filters.sortBy !== 'match') params.sort_by = filters.sortBy;
      if (filters?.companyId) params.company_id = filters.companyId;
      if (filters?.status) params.status = filters.status;
      if (filters?.limit) params.limit = filters.limit;
      if (filters?.skip) params.skip = filters.skip;

      const res = await apiClient.get('/jobs', { params, signal });
      return Array.isArray(res.data) ? res.data.map(mapServerJob) : [];
    } catch (err: any) {
      if (axios.isCancel(err)) throw err;
      let jobs = getStored<Job[]>('hiresense_jobs', INITIAL_JOBS).map(mapServerJob);
      if (filters?.search) {
        const q = filters.search.toLowerCase();
        jobs = jobs.filter(
          (j) =>
            j.title.toLowerCase().includes(q) ||
            (j.requiredSkills || []).some((s) => s.toLowerCase().includes(q))
        );
      }
      if (filters?.location && filters.location !== 'all') {
        jobs = jobs.filter((j) => j.location.toLowerCase().includes(filters.location!.toLowerCase()));
      }
      if (filters?.jobType && filters.jobType !== 'all') {
        jobs = jobs.filter((j) => j.jobType === filters.jobType);
      }
      if (filters?.experienceLevel && filters.experienceLevel !== 'all') {
        jobs = jobs.filter((j) => j.experienceLevel === filters.experienceLevel);
      }
      if (filters?.status && filters.status !== 'all') {
        jobs = jobs.filter((j) => j.status === filters.status);
      }
      return jobs;
    }
  },

  async seedMultiIndustryJobs(): Promise<any> {
    try {
      const res = await apiClient.post('/jobs/seed-multi-industry');
      return res.data;
    } catch {
      try {
        const res = await apiClient.get('/jobs/seed-multi-industry');
        return res.data;
      } catch (e) {
        console.warn('Seeding failed or endpoint not reachable:', e);
        return null;
      }
    }
  },

  async getJobById(id: string): Promise<Job | null> {
    try {
      const res = await apiClient.get(`/jobs/${id}`);
      return res.data ? mapServerJob(res.data) : null;
    } catch {
      const jobs = getStored<Job[]>('hiresense_jobs', INITIAL_JOBS).map(mapServerJob);
      return jobs.find((j) => j.id === id) || null;
    }
  },

  async createJob(jobData: Partial<Job>): Promise<Job> {
    try {
      const payload = {
        company_id: jobData.companyId,
        title: jobData.title,
        description: jobData.description,
        requirements: jobData.requirements,
        benefits: jobData.benefits,
        job_type: jobData.jobType || 'full_time',
        location: jobData.location || 'TP.HCM',
        salary_min: jobData.salaryMin,
        salary_max: jobData.salaryMax,
        currency: jobData.currency || 'VND',
        experience_level: jobData.experienceLevel || 'mid',
        required_skills: jobData.requiredSkills || [],
        preferred_skills: jobData.preferredSkills || [],
      };
      const res = await apiClient.post('/jobs', payload);
      return mapServerJob(res.data);
    } catch (err: any) {
      if (err.response) {
        throw err;
      }
      if (!isDemoSession()) throw err;

      const jobs = getStored<Job[]>('hiresense_jobs', INITIAL_JOBS);
      const newJob: Job = {
        id: `job-${Date.now()}`,
        companyId: jobData.companyId || 'comp-1',
        companyName: jobData.companyName || 'VNG Corporation',
        title: jobData.title || 'Untitled Role',
        description: jobData.description || '',
        requirements: jobData.requirements || '',
        benefits: jobData.benefits || '',
        jobType: jobData.jobType || 'full_time',
        location: jobData.location || 'TP.HCM',
        salaryMin: jobData.salaryMin,
        salaryMax: jobData.salaryMax,
        currency: 'VND',
        experienceLevel: jobData.experienceLevel || 'mid',
        status: jobData.status || 'published',
        requiredSkills: jobData.requiredSkills || [],
        preferredSkills: jobData.preferredSkills || [],
        createdAt: new Date().toISOString(),
      };
      setStored('hiresense_jobs', [newJob, ...jobs]);
      return newJob;
    }
  },

  async updateJobStatus(jobId: string, status: Job['status'], reason?: string): Promise<Job> {
    try {
      const res = await apiClient.put(`/jobs/${jobId}`, { status, rejection_reason: reason });
      if (res.data) {
        return mapServerJob(res.data);
      }
    } catch (err: any) {
      if (err.response && !isDemoSession()) throw err;
    }
    const jobs = getStored<Job[]>('hiresense_jobs', INITIAL_JOBS);
    const updated = jobs.map((j) => (j.id === jobId ? { ...j, status, rejectionReason: reason } : j));
    setStored('hiresense_jobs', updated);
    return updated.find((j) => j.id === jobId)!;
  },

  async reportJob(jobId: string, reason: string, details: string): Promise<{ message: string; status: string }> {
    const res = await apiClient.post(`/jobs/${jobId}/report`, { reason, details });
    return res.data;
  },

  // ================= CVS =================
  async getCVById(cvId: string): Promise<CV> {
    const res = await apiClient.get(`/cvs/${cvId}`);
    return mapServerCV(res.data);
  },

  async getCandidateCVs(candidateId: string, signal?: AbortSignal): Promise<CV[]> {
    try {
      const res = await apiClient.get('/cvs', { params: { candidate_id: candidateId }, signal });
      if (Array.isArray(res.data)) {
        return res.data.map(mapServerCV);
      }
    } catch (err: any) {
      if (axios.isCancel(err)) throw err;
    }

    // Fallback ONLY in offline/demo session and strictly isolated per candidateId
    if (!isDemoSession()) return [];
    const fallbackSeed = candidateId === 'user-cand-1' ? INITIAL_CVS : [];
    return getStored<CV[]>(cvStorageKey(candidateId), fallbackSeed).map(mapServerCV);
  },

  async uploadAndAnalyzeCV(file: File, candidateId: string): Promise<CV> {
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('candidate_id', candidateId);

      const res = await apiClient.post('/cvs/upload', formData);
      const cv = mapServerCV(res.data);

      // Update scoped offline cache if active
      if (isDemoSession()) {
        const key = cvStorageKey(candidateId);
        const existing = getStored<CV[]>(key, candidateId === 'user-cand-1' ? INITIAL_CVS : []);
        setStored(key, [cv, ...existing.map((c) => ({ ...c, isPrimary: false }))]);
      }
      return cv;
    } catch (apiErr: any) {
      let detailMsg = 'Không thể kết nối đến máy chủ Backend AI. Vui lòng kiểm tra lại dịch vụ Backend.';
      if (apiErr.response?.status === 401) {
        detailMsg = 'Phiên đăng nhập đã hết hạn hoặc chưa hợp lệ. Vui lòng đăng nhập lại tài khoản thật để tải CV.';
      } else if (apiErr.code === 'ECONNABORTED' || apiErr.message?.includes('timeout')) {
        detailMsg = 'Hệ thống AI xử lý tệp quá thời gian chờ (timeout). Vui lòng thử lại.';
      } else if (apiErr.response?.data?.detail) {
        detailMsg =
          typeof apiErr.response.data.detail === 'string'
            ? apiErr.response.data.detail
            : apiErr.response.data.detail.message || JSON.stringify(apiErr.response.data.detail);
      } else if (apiErr.message) {
        detailMsg = `Lỗi kết nối máy chủ: ${apiErr.message}`;
      }

      const key = cvStorageKey(candidateId);
      const existing = getStored<CV[]>(key, []);
      const failedCv: CV = {
        id: `cv-${Date.now()}`,
        candidateId,
        fileName: file.name,
        fileUrl: URL.createObjectURL(file),
        fileSize: file.size,
        isPrimary: existing.length === 0,
        extractionStatus: 'failed',
        extractionError: detailMsg,
        contentValidated: false,
        parsedData: {
          fullName: 'Lỗi tải lên',
          email: '',
          phone: '',
          summary: detailMsg,
          hardSkills: [],
          softSkills: [],
          education: [],
          experience: [],
          certifications: [],
          languages: [],
          missingFields: [detailMsg],
        },
        createdAt: new Date().toISOString(),
      };
      if (isDemoSession()) {
        setStored(key, [failedCv, ...existing]);
      }
      return failedCv;
    }
  },

  async deleteCV(cvId: string, candidateId?: string): Promise<boolean> {
    try {
      await apiClient.delete(`/cvs/${cvId}`);
    } catch (err: any) {
      if (err.response && err.response.status !== 404 && !isDemoSession()) {
        throw err;
      }
    }

    if (candidateId) {
      const key = cvStorageKey(candidateId);
      const items = getStored<CV[]>(key, []);
      if (items.length) {
        setStored(key, items.filter((c) => c.id !== cvId));
      }
    }
    return true;
  },

  async setPrimaryCV(cvId: string, candidateId?: string): Promise<boolean> {
    try {
      await apiClient.put(`/cvs/${cvId}/primary`);
    } catch (err: any) {
      if (err.response && !isDemoSession()) throw err;
    }

    if (candidateId) {
      const key = cvStorageKey(candidateId);
      const items = getStored<CV[]>(key, []);
      if (items.length) {
        setStored(key, items.map((c) => ({ ...c, isPrimary: c.id === cvId })));
      }
    }
    return true;
  },

  async updateCVParsedData(cvId: string, updatedData: any, candidateId?: string): Promise<CV> {
    try {
      const res = await apiClient.put(`/cvs/${cvId}/parsed-data`, updatedData);
      const mapped = mapServerCV(res.data);
      matchMemoryCache.clear();
      return mapped;
    } catch (err: any) {
      if (err.response && !isDemoSession()) {
        throw err;
      }
      const key = cvStorageKey(candidateId || 'user-cand-1');
      const cvs = getStored<CV[]>(key, []);
      const idx = cvs.findIndex((c) => c.id === cvId);
      if (idx !== -1) {
        cvs[idx] = {
          ...cvs[idx],
          contentValidated: true,
          extractionStatus: 'completed',
          parsedData: {
            ...cvs[idx].parsedData,
            fullName: updatedData.full_name ?? cvs[idx].parsedData?.fullName,
            email: updatedData.email ?? cvs[idx].parsedData?.email,
            phone: updatedData.phone ?? cvs[idx].parsedData?.phone,
            summary: updatedData.summary ?? cvs[idx].parsedData?.summary,
            hardSkills: updatedData.hard_skills ?? cvs[idx].parsedData?.hardSkills ?? [],
            softSkills: updatedData.soft_skills ?? cvs[idx].parsedData?.softSkills ?? [],
          } as any,
        };
        setStored(key, cvs);
        matchMemoryCache.clear();
        return cvs[idx];
      }
      throw new Error('Không tìm thấy CV để cập nhật.');
    }
  },

  // ================= MATCHING =================
  calculateMatchScore(cv: CV, job: Job): MatchScoreBreakdown {
    if (!cv || cv.extractionStatus === 'failed' || cv.extractionStatus === 'extraction_failed' || !cv.parsedData) {
      return {
        overallScore: 0,
        hardSkillsScore: 0,
        semanticScore: 0,
        experienceScore: 0,
        matchedSkills: [],
        missingRequiredSkills: job?.requiredSkills || [],
        missingPreferredSkills: job?.preferredSkills || [],
        aiExplanation: 'Không thể tính điểm do dữ liệu CV chưa được trích xuất chính xác hoặc bị lỗi.',
        recommendations: ['Vui lòng tải lên file CV hợp lệ để hệ thống phân tích.'],
      };
    }

    const cvSkillsStr = (cv.parsedData.hardSkills || []).join('|');
    const jobSkillsStr = (job.requiredSkills || []).join('|');
    const cacheKey = `match_v3_${cv.id}_${job.id}_${cvSkillsStr}_${jobSkillsStr}`;
    const cached = matchMemoryCache.get(cacheKey);
    if (cached) return cached;

    const normCvSkills = new Set((cv.parsedData.hardSkills || []).map(normalizeClientSkill));
    const reqSkills = job.requiredSkills || [];
    const prefSkills = job.preferredSkills || [];

    const matchedReq = reqSkills.filter((s) => normCvSkills.has(normalizeClientSkill(s)));
    const missingReq = reqSkills.filter((s) => !normCvSkills.has(normalizeClientSkill(s)));
    const matchedPref = prefSkills.filter((s) => normCvSkills.has(normalizeClientSkill(s)));
    const missingPref = prefSkills.filter((s) => !normCvSkills.has(normalizeClientSkill(s)));

    const hardSkillRatio = reqSkills.length > 0 ? matchedReq.length / reqSkills.length : 0;
    const prefRatio = prefSkills.length > 0 ? matchedPref.length / prefSkills.length : 0;
    const hardSkillsScore = Math.round(hardSkillRatio * 100);

    let semanticScore = 0;
    if (hardSkillsScore > 0) {
      semanticScore = Math.min(100, Math.round(40 + hardSkillsScore * 0.4 + matchedPref.length * 5));
    } else if (matchedPref.length > 0) {
      semanticScore = Math.min(25, matchedPref.length * 8);
    }

    const hasExp = (cv.parsedData.experience || []).length > 0;
    let experienceScore = 0;
    if (!hasExp && hardSkillsScore === 0) {
      experienceScore = 0;
    } else if (!hasExp) {
      experienceScore = Math.round(hardSkillsScore * 0.25);
    } else if (hardSkillsScore === 0) {
      experienceScore = Math.min(15, Math.round(prefRatio * 20));
    } else {
      experienceScore = Math.min(100, Math.round(55 + prefRatio * 25 + hardSkillsScore * 0.2));
    }

    const overallScore = Math.min(
      100,
      Math.round(hardSkillsScore * 0.5 + semanticScore * 0.3 + experienceScore * 0.2)
    );

    let aiExplanation = '';
    if (overallScore >= 80) {
      aiExplanation = `Hồ sơ có độ tương thích cao (${overallScore}%). Ứng viên đáp ứng ${matchedReq.length}/${reqSkills.length} kỹ năng bắt buộc và có kinh nghiệm thực tế phù hợp.`;
    } else if (overallScore >= 45) {
      aiExplanation = `Hồ sơ tương thích một phần (${overallScore}%). Ứng viên đáp ứng ${matchedReq.length}/${reqSkills.length} kỹ năng cốt lõi. Cần bổ sung thêm kỹ năng chuyên sâu.`;
    } else {
      aiExplanation = `Hồ sơ tương thích thấp (${overallScore}%). Thiếu ${missingReq.length} kỹ năng bắt buộc cho vị trí này.`;
    }

    if (missingReq.length > 0) {
      aiExplanation += ` Cần chú ý đánh giá thêm kỹ năng còn thiếu: ${missingReq.join(', ')}.`;
    }

    const recommendations = missingReq.map((skill) => `Bổ sung dự án thực tế hoặc chứng chỉ liên quan đến ${skill}.`);
    if (missingPref.length > 0) {
      recommendations.push(
        `Tìm hiểu thêm về ${missingPref.slice(0, 2).join(', ')} để nâng cao tính cạnh tranh so với các ứng viên khác.`
      );
    }

    const result: MatchScoreBreakdown = {
      overallScore,
      hardSkillsScore,
      semanticScore,
      experienceScore,
      matchedSkills: [...matchedReq, ...matchedPref],
      missingRequiredSkills: missingReq,
      missingPreferredSkills: missingPref,
      aiExplanation,
      recommendations,
    };

    matchMemoryCache.set(cacheKey, result);
    return result;
  },

  async calculateMatchViaBackend(cvId: string, jobId: string): Promise<MatchScoreBreakdown> {
    const res = await apiClient.post('/matching/calculate', { cv_id: cvId, job_id: jobId });
    return mapMatchBreakdown(res.data);
  },

  async getAllCVMatchResults(cvId: string): Promise<Array<{ jobId: string; breakdown: MatchScoreBreakdown }>> {
    try {
      const res = await apiClient.get('/matching/results', { params: { cv_id: cvId } });
      if (!Array.isArray(res.data)) return [];
      return res.data.map((item: any) => ({
        jobId: item.job_id || item.jobId,
        breakdown: mapMatchBreakdown(item),
      }));
    } catch {
      return [];
    }
  },

  // ================= APPLICATIONS =================
  async applyToJob(jobId: string, cvId: string, coverLetter?: string): Promise<Application> {
    try {
      const res = await apiClient.post('/applications', {
        job_id: jobId,
        cv_id: cvId,
        cover_letter: coverLetter,
      });
      return mapServerApplication(res.data);
    } catch (err: any) {
      // Surface real validation errors (duplicate application, invalid CV, etc.)
      if (err.response) {
        throw err;
      }
      if (!isDemoSession()) throw err;

      // Offline demo fallback
      const currentUser = getCurrentStoredUser();
      const candId = currentUser?.id || 'user-cand-1';
      const jobs = getStored<Job[]>('hiresense_jobs', INITIAL_JOBS);
      const cvs = getStored<CV[]>(cvStorageKey(candId), INITIAL_CVS);
      const apps = getStored<Application[]>('hiresense_applications', INITIAL_APPLICATIONS);

      const job = jobs.find((j) => j.id === jobId);
      const cv = cvs.find((c) => c.id === cvId) || cvs[0];
      const breakdown = job && cv ? this.calculateMatchScore(cv, job) : undefined;

      const newApp: Application = {
        id: `app-${Date.now()}`,
        jobId,
        jobTitle: job?.title || 'Công việc đã ứng tuyển',
        companyName: job?.companyName || 'Công ty đối tác',
        candidateId: candId,
        candidateName: cv?.parsedData?.fullName || currentUser?.fullName || 'Ứng viên',
        candidateEmail: cv?.parsedData?.email || currentUser?.email || '',
        cvId,
        status: 'submitted',
        coverLetter,
        matchScore: breakdown?.overallScore ?? 0,
        matchBreakdown: breakdown,
        createdAt: new Date().toISOString(),
      };
      setStored('hiresense_applications', [newApp, ...apps]);
      return newApp;
    }
  },

  async getApplications(role: 'candidate' | 'recruiter' | 'admin', signal?: AbortSignal): Promise<Application[]> {
    try {
      const res = await apiClient.get('/applications', { signal });
      if (Array.isArray(res.data)) {
        return res.data.map(mapServerApplication);
      }
    } catch (err: any) {
      if (axios.isCancel(err)) throw err;
      if (!isDemoSession()) return [];
    }

    const currentUser = getCurrentStoredUser();
    const candId = currentUser?.id || 'user-cand-1';
    const rawApps = getStored<Application[]>('hiresense_applications', INITIAL_APPLICATIONS);
    const normalized = rawApps.map((a) => ({
      ...a,
      matchScore: a.matchScore ?? 0,
      matchBreakdown: a.matchBreakdown ? mapMatchBreakdown(a.matchBreakdown) : undefined,
    }));
    if (role === 'candidate') {
      return normalized.filter((a) => a.candidateId === candId);
    }
    return normalized;
  },

  async updateApplicationStatus(appId: string, status: Application['status'], notes?: string): Promise<Application> {
    try {
      const res = await apiClient.put(`/applications/${appId}/status`, {
        status,
        internal_notes: notes,
      });
      return mapServerApplication(res.data);
    } catch (err: any) {
      if (err.response && !isDemoSession()) throw err;
    }

    const apps = getStored<Application[]>('hiresense_applications', INITIAL_APPLICATIONS);
    const updated = apps.map((a) =>
      a.id === appId
        ? { ...a, status, internalNotes: notes !== undefined ? notes : a.internalNotes }
        : a
    );
    setStored('hiresense_applications', updated);
    return updated.find((a) => a.id === appId)!;
  },

  async withdrawApplication(appId: string): Promise<void> {
    try {
      await apiClient.delete(`/applications/${appId}`);
      return;
    } catch (err: any) {
      if (err.response && !isDemoSession()) throw err;
    }
    const apps = getStored<Application[]>('hiresense_applications', INITIAL_APPLICATIONS);
    setStored(
      'hiresense_applications',
      apps.map((a) => (a.id === appId ? { ...a, status: 'withdrawn' } : a))
    );
  },

  // ================= COMPANIES =================
  async getCompanies(): Promise<Company[]> {
    try {
      const res = await apiClient.get('/companies');
      if (Array.isArray(res.data)) {
        return res.data.map(mapServerCompany);
      }
    } catch (e) {
      console.warn('Backend getCompanies failed, fallback to demo data:', e);
    }
    return getStored<Company[]>('hiresense_companies', INITIAL_COMPANIES);
  },

  async getMyCompany(): Promise<Company | null> {
    try {
      const res = await apiClient.get('/companies/me');
      return res.data ? mapServerCompany(res.data) : null;
    } catch {
      const comps = await this.getCompanies();
      return comps[0] || null;
    }
  },

  async updateCompany(companyId: string, data: Partial<Company>): Promise<Company> {
    const payload = {
      name: data.name || '',
      website: data.website || null,
      industry: data.industry || null,
      company_size: data.companySize || null,
      address: data.address || null,
      description: data.description || null,
    };
    const res = await apiClient.put(`/companies/${companyId}`, payload);
    return mapServerCompany(res.data);
  },

  // ================= PROFILE =================
  async getCandidateProfile(): Promise<CandidateProfile & { fullName?: string; phone?: string }> {
    const res = await apiClient.get('/auth/profile');
    const d = res.data;
    return {
      id: d.id,
      userId: d.user_id,
      fullName: d.full_name,
      phone: d.phone,
      title: d.title || '',
      bio: d.bio || '',
      location: d.location || '',
      yearsOfExperience: d.years_of_experience || 0,
      expectedSalary: d.expected_salary,
      githubUrl: d.github_url || '',
      linkedinUrl: d.linkedin_url || '',
      portfolioUrl: d.portfolio_url || '',
    };
  },

  async updateCandidateProfile(data: {
    fullName?: string;
    phone?: string;
    title?: string;
    bio?: string;
    location?: string;
    expectedSalary?: number | null;
    githubUrl?: string;
    linkedinUrl?: string;
    portfolioUrl?: string;
  }): Promise<CandidateProfile & { fullName?: string; phone?: string }> {
    const res = await apiClient.put('/auth/profile', {
      full_name: data.fullName,
      phone: data.phone,
      title: data.title,
      bio: data.bio,
      location: data.location,
      expected_salary: data.expectedSalary,
      github_url: data.githubUrl,
      linkedin_url: data.linkedinUrl,
      portfolio_url: data.portfolioUrl,
    });
    const d = res.data;
    return {
      id: d.id,
      userId: d.user_id,
      fullName: d.full_name,
      phone: d.phone,
      title: d.title || '',
      bio: d.bio || '',
      location: d.location || '',
      yearsOfExperience: d.years_of_experience || 0,
      expectedSalary: d.expected_salary,
      githubUrl: d.github_url || '',
      linkedinUrl: d.linkedin_url || '',
      portfolioUrl: d.portfolio_url || '',
    };
  },

  // ================= NOTIFICATIONS =================
  async getNotifications(): Promise<InAppNotification[]> {
    try {
      const res = await apiClient.get('/notifications');
      if (Array.isArray(res.data)) {
        return res.data.map((n: any) => ({
          id: n.id,
          userId: n.user_id,
          title: n.title,
          message: n.message,
          type: n.type,
          link: n.link,
          isRead: Boolean(n.is_read),
          createdAt: n.created_at,
        }));
      }
      return [];
    } catch {
      return [];
    }
  },

  async markNotificationRead(notifId: string): Promise<void> {
    await apiClient.put(`/notifications/${notifId}/read`).catch(() => { });
  },

  async markAllNotificationsRead(): Promise<void> {
    await apiClient.put('/notifications/read-all').catch(() => { });
  },

  // ================= ADMIN PORTAL =================
  async getAdminStats(): Promise<AdminStats | null> {
    try {
      const res = await apiClient.get('/admin/stats');
      const d = res.data;
      return {
        totalUsers: d.total_users ?? 0,
        candidateCount: d.candidate_count ?? 0,
        recruiterCount: d.recruiter_count ?? 0,
        totalCompanies: d.total_companies ?? 0,
        verifiedCompanies: d.verified_companies ?? 0,
        totalJobs: d.total_jobs ?? 0,
        publishedJobs: d.published_jobs ?? 0,
        pendingJobs: d.pending_jobs ?? 0,
        totalCvs: d.total_cvs ?? 0,
        completedCvs: d.completed_cvs ?? 0,
        cvSuccessRate: d.cv_success_rate ?? 100,
        totalMatches: d.total_matches ?? 0,
        totalApplications: d.total_applications ?? 0,
        pendingReports: d.pending_reports ?? 0,
      };
    } catch {
      return null;
    }
  },

  async getAdminUsers(role?: string): Promise<User[]> {
    const params = role && role !== 'all' ? { role } : undefined;
    const res = await apiClient.get('/admin/users', { params });
    return (Array.isArray(res.data) ? res.data : []).map((u: any) => ({
      id: u.id,
      email: u.email,
      fullName: u.full_name,
      phone: u.phone,
      role: u.role,
      isActive: Boolean(u.is_active),
      isVerified: Boolean(u.is_verified),
      createdAt: u.created_at,
    }));
  },

  async toggleUserActive(userId: string): Promise<User> {
    const res = await apiClient.put(`/admin/users/${userId}/toggle-active`);
    const u = res.data;
    return {
      id: u.id,
      email: u.email,
      fullName: u.full_name,
      phone: u.phone,
      role: u.role,
      isActive: Boolean(u.is_active),
      isVerified: Boolean(u.is_verified),
      createdAt: u.created_at,
    };
  },

  async getAdminCompanies(): Promise<Company[]> {
    try {
      const res = await apiClient.get('/admin/companies');
      return Array.isArray(res.data) ? res.data.map(mapServerCompany) : [];
    } catch {
      return this.getCompanies();
    }
  },

  async verifyCompany(companyId: string, verificationStatus: string, taxId?: string): Promise<void> {
    await apiClient.put(`/admin/companies/${companyId}/verify`, null, {
      params: { verification_status: verificationStatus, tax_id: taxId || undefined },
    });
  },

  async moderateJob(jobId: string, status: Job['status'], rejectionReason?: string): Promise<void> {
    try {
      await apiClient.put(`/admin/jobs/${jobId}/moderate`, null, {
        params: { status, rejection_reason: rejectionReason || undefined },
      });
    } catch (err: any) {
      if (err.response && !isDemoSession()) throw err;
      await this.updateJobStatus(jobId, status, rejectionReason);
    }
  },

  async getJobReports(statusFilter?: string): Promise<JobReportItem[]> {
    try {
      const params = statusFilter && statusFilter !== 'all' ? { status_filter: statusFilter } : undefined;
      const res = await apiClient.get('/admin/reports', { params });
      return (Array.isArray(res.data) ? res.data : []).map((r: any) => ({
        id: r.id,
        jobId: r.job_id,
        jobTitle: r.job_title || 'Tin tuyển dụng',
        companyName: r.company_name || 'Doanh nghiệp',
        reporterId: r.reporter_id,
        reason: r.reason,
        details: r.details,
        status: r.status,
        actionTaken: r.action_taken,
        createdAt: r.created_at,
      }));
    } catch {
      return [];
    }
  },

  async resolveJobReport(reportId: string, action: 'suspend_job' | 'dismiss' | 'mark_reviewed', notes?: string): Promise<void> {
    await apiClient.put(`/admin/reports/${reportId}/action`, null, {
      params: { action, notes: notes || undefined },
    });
  },

  async getAuditLogs(limit = 30): Promise<AuditLogItem[]> {
    try {
      const res = await apiClient.get('/admin/audit-logs', { params: { limit } });
      return (Array.isArray(res.data) ? res.data : []).map((l: any) => ({
        id: l.id,
        action: l.action,
        userId: l.user_id,
        userEmail: l.user_email || 'System',
        targetType: l.target_type,
        targetId: l.target_id,
        details: l.details || {},
        ipAddress: l.ip_address || '127.0.0.1',
        createdAt: l.created_at,
      }));
    } catch {
      return [];
    }
  },

  // ================= MOBILE AVATAR & LOGO UPLOAD =================
  async uploadAvatar(file: File, userId?: string): Promise<string> {
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (userId) formData.append('user_id', userId);
      const res = await apiClient.post('/cvs/upload-avatar', formData);
      return resolveMediaUrl(res.data.file_url) || res.data.file_url;
    } catch (err) {
      console.warn('Backend upload-avatar failed, fallback to local object URL:', err);
      return URL.createObjectURL(file);
    }
  },

  async uploadCompanyLogo(file: File, companyId?: string): Promise<string> {
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (companyId) formData.append('company_id', companyId);
      const res = await apiClient.post('/cvs/upload-logo', formData);
      return resolveMediaUrl(res.data.logo_url) || res.data.logo_url;
    } catch (err) {
      console.warn('Backend upload-logo failed, fallback to local object URL:', err);
      return URL.createObjectURL(file);
    }
  },

  // ================= REAL-WORLD URL QUERY TOOL (RECRUITER) =================
  async extractJobFromUrl(url: string): Promise<UrlExtractedJob> {
    const res = await apiClient.post('/jobs/extract-from-url', { url: url.trim() });
    const d = res.data;
    return {
      sourceUrl: d.source_url,
      sourceTitle: d.source_title,
      title: d.title || '',
      companyName: d.company_name,
      location: d.location || 'TP. Hồ Chí Minh',
      jobType: d.job_type || 'full_time',
      salaryMin: d.salary_min ?? undefined,
      salaryMax: d.salary_max ?? undefined,
      experienceLevel: d.experience_level || 'mid',
      description: d.description || '',
      requirements: d.requirements || '',
      benefits: d.benefits || '',
      requiredSkills: Array.isArray(d.required_skills) ? d.required_skills : [],
      preferredSkills: Array.isArray(d.preferred_skills) ? d.preferred_skills : [],
      extractionMethod: d.extraction_method || 'heuristic_html',
    };
  },

  async getSavedJobs(): Promise<Job[]> {
    try {
      const res = await apiClient.get('/jobs/saved');
      return Array.isArray(res.data) ? res.data.map(mapServerJob) : [];
    } catch {
      return [];
    }
  },

  async toggleSaveJob(jobId: string): Promise<{ saved: boolean; message: string }> {
    const res = await apiClient.post(`/jobs/${jobId}/save`);
    return res.data;
  },

  async scheduleInterview(
    appId: string,
    payload: { scheduledAt: string; mode: 'online' | 'offline'; locationOrLink: string; note?: string }
  ): Promise<Application> {
    const res = await apiClient.post(`/applications/${appId}/schedule-interview`, {
      scheduled_at: payload.scheduledAt,
      mode: payload.mode,
      location_or_link: payload.locationOrLink,
      note: payload.note || null,
    });
    return mapServerApplication(res.data);
  },

  async getCompanyDetail(companyId: string): Promise<Company & { avgRating: number; reviewCount: number }> {
    const res = await apiClient.get(`/companies/${companyId}`);
    return {
      ...mapServerCompany(res.data),
      avgRating: res.data.avg_rating ?? 0,
      reviewCount: res.data.review_count ?? 0,
    };
  },

  async getCompanyReviews(companyId: string): Promise<import('../types').CompanyReview[]> {
    const res = await apiClient.get(`/companies/${companyId}/reviews`);
    return Array.isArray(res.data)
      ? res.data.map((r: any) => ({
        id: r.id,
        companyId: r.company_id,
        reviewerName: r.reviewer_name,
        rating: r.rating,
        title: r.title,
        pros: r.pros,
        cons: r.cons,
        createdAt: r.created_at,
      }))
      : [];
  },

  async createCompanyReview(
    companyId: string,
    payload: { rating: number; title: string; pros: string; cons?: string }
  ): Promise<import('../types').CompanyReview> {
    const res = await apiClient.post(`/companies/${companyId}/reviews`, payload);
    const r = res.data;
    return {
      id: r.id,
      companyId: r.company_id,
      reviewerName: r.reviewer_name,
      rating: r.rating,
      title: r.title,
      pros: r.pros,
      cons: r.cons,
      createdAt: r.created_at,
    };
  },

  async getRecommendedJobs(cvId?: string, limit = 4): Promise<
    Array<{
      job: Job;
      overallScore: number;
      matchedSkills: string[];
      missingRequiredSkills: string[];
      aiExplanation: string;
    }>
  > {
    try {
      const res = await apiClient.get('/matching/recommended-jobs', {
        params: { ...(cvId ? { cv_id: cvId } : {}), limit },
      });
      if (!Array.isArray(res.data)) return [];
      return res.data.map((item: any) => ({
        job: mapServerJob(item.job),
        overallScore: item.overall_score ?? 0,
        matchedSkills: item.matched_skills || [],
        missingRequiredSkills: item.missing_required_skills || [],
        aiExplanation: item.ai_explanation || '',
      }));
    } catch {
      return [];
    }
  },

  async evaluateMockInterview(payload: {
    jobTitle: string;
    question: string;
    answer: string;
    cvId?: string;
    cvSkills?: string[];
  }): Promise<{
    score: number;
    strengths: string[];
    improvements: string[];
    sampleBetterAnswer: string;
    modelVersion: string;
  }> {
    const res = await apiClient.post('/matching/mock-interview/evaluate', {
      job_title: payload.jobTitle,
      question: payload.question,
      answer: payload.answer,
      cv_id: payload.cvId,
      cv_skills: payload.cvSkills || [],
    });
    return {
      score: res.data.score ?? 0,
      strengths: res.data.strengths || [],
      improvements: res.data.improvements || [],
      sampleBetterAnswer: res.data.sample_better_answer || '',
      modelVersion: res.data.model_version || 'ai',
    };
  },

  async createJobAlert(payload: { keywords: string; location?: string; email?: string }): Promise<{ message: string }> {
    const res = await apiClient.post('/jobs/alerts', payload);
    return res.data;
  },

  async searchTalentPool(q?: string): Promise<
    Array<{
      cvId: string;
      candidateName: string;
      title: string;
      location: string;
      yearsOfExperience: number;
      hardSkills: string[];
      summary: string;
    }>
  > {
    const res = await apiClient.get('/cvs/talent-pool', { params: q ? { q } : {} });
    return Array.isArray(res.data)
      ? res.data.map((r: any) => ({
          cvId: r.cv_id,
          candidateName: r.candidate_name,
          title: r.title,
          location: r.location,
          yearsOfExperience: r.years_of_experience ?? 0,
          hardSkills: r.hard_skills || [],
          summary: r.summary || '',
        }))
      : [];
  },

  async createCvFromBuilder(payload: {
    fullName: string;
    title: string;
    email?: string;
    phone?: string;
    address?: string;
    summary: string;
    yearsOfExperience: number;
    hardSkills: string[];
    experienceText: string;
    educationText: string;
  }): Promise<CV> {
    const res = await apiClient.post('/cvs/builder', {
      full_name: payload.fullName,
      title: payload.title,
      email: payload.email,
      phone: payload.phone,
      address: payload.address,
      summary: payload.summary,
      years_of_experience: payload.yearsOfExperience,
      hard_skills: payload.hardSkills,
      experience_text: payload.experienceText,
      education_text: payload.educationText,
    });
    return mapServerCV(res.data);
  },

  async getApplicationMessages(appId: string): Promise<
    Array<{ id: string; senderName: string; senderRole: string; content: string; createdAt: string }>
  > {
    const res = await apiClient.get(`/applications/${appId}/messages`);
    return Array.isArray(res.data)
      ? res.data.map((m: any) => ({
          id: m.id,
          senderName: m.sender_name,
          senderRole: m.sender_role,
          content: m.content,
          createdAt: m.created_at,
        }))
      : [];
  },

  async sendApplicationMessage(appId: string, content: string): Promise<{
    id: string;
    senderName: string;
    senderRole: string;
    content: string;
    createdAt: string;
  }> {
    const res = await apiClient.post(`/applications/${appId}/messages`, { content });
    return {
      id: res.data.id,
      senderName: res.data.sender_name,
      senderRole: res.data.sender_role,
      content: res.data.content,
      createdAt: res.data.created_at,
    };
  },

  // ================= AI COPILOT (CV REVIEW, JD DRAFT, INTERVIEW GUIDE) =================
  async reviewCVWithAI(cvId: string, jobId?: string): Promise<CVAIReview> {
    const res = await apiClient.post(`/cvs/${cvId}/ai-review`, jobId ? { job_id: jobId } : {});
    const d = res.data;
    return {
      cvId: d.cv_id,
      jobId: d.job_id,
      atsScore: Number(d.ats_score ?? 0),
      strengths: Array.isArray(d.strengths) ? d.strengths : [],
      weaknesses: Array.isArray(d.weaknesses) ? d.weaknesses : [],
      suggestedSummary: d.suggested_summary || '',
      suggestedCoverLetter: d.suggested_cover_letter || '',
      missingKeywords: Array.isArray(d.missing_keywords) ? d.missing_keywords : [],
      modelVersion: d.model_version || 'ai',
    };
  },

  async draftJobWithAI(payload: {
    title: string;
    industry?: string;
    experienceLevel?: string;
    keywords?: string[];
  }): Promise<JobAIDraft> {
    const res = await apiClient.post('/jobs/ai-draft', {
      title: payload.title.trim(),
      industry: payload.industry,
      experience_level: payload.experienceLevel || 'mid',
      keywords: payload.keywords || [],
    });
    const d = res.data;
    return {
      title: d.title || payload.title,
      description: d.description || '',
      requirements: d.requirements || '',
      benefits: d.benefits || '',
      requiredSkills: Array.isArray(d.required_skills) ? d.required_skills : [],
      preferredSkills: Array.isArray(d.preferred_skills) ? d.preferred_skills : [],
      modelVersion: d.model_version || 'ai',
    };
  },

  async generateInterviewGuide(applicationId: string): Promise<InterviewGuide> {
    const res = await apiClient.post(`/applications/${applicationId}/interview-guide`);
    const d = res.data;
    return {
      applicationId: d.application_id,
      executiveSummary: d.executive_summary || '',
      strengths: Array.isArray(d.strengths) ? d.strengths : [],
      risksToVerify: Array.isArray(d.risks_to_verify) ? d.risks_to_verify : [],
      interviewQuestions: Array.isArray(d.interview_questions) ? d.interview_questions : [],
      modelVersion: d.model_version || 'ai',
    };
  },
};
