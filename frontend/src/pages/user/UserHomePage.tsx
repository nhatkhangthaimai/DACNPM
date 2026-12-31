import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useCandidateCVs, useInvalidateQueries, useJobs } from '../../hooks/useQueries';
import { apiService } from '../../services/api';
import { Company, Job } from '../../types';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { SkillBadge } from '../../components/ui/SkillBadge';
import {
  Search,
  MapPin,
  Briefcase,
  DollarSign,
  Building2,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Upload,
  Send,
  Clock,
  Heart,
  ExternalLink,
} from 'lucide-react';

const POPULAR_TAGS = [
  'ReactJS',
  'Python',
  'Kế toán',
  'Marketing',
  'UI/UX',
  'Nhân sự',
  'Logistics',
  'Giáo viên',
];

const INDUSTRY_CATEGORIES: { id: string; label: string; pattern?: RegExp }[] = [
  { id: 'all', label: 'Tất cả ngành nghề' },
  { id: 'it', label: 'CNTT / Phần mềm', pattern: /react|python|java|devops|frontend|backend|ai|data|lập trình|software|developer|engineer/i },
  { id: 'finance', label: 'Kế toán / Tài chính', pattern: /kế toán|tài chính|kiểm toán|thuế|misa|ngân hàng/i },
  { id: 'marketing', label: 'Marketing / Kinh doanh', pattern: /marketing|seo|content|sales|kinh doanh|bán hàng|ads/i },
  { id: 'hr', label: 'Nhân sự / Hành chính', pattern: /nhân sự|hr|tuyển dụng|hành chính|c&b/i },
  { id: 'design', label: 'Thiết kế / Sáng tạo', pattern: /thiết kế|design|ui|ux|figma|đồ họa|photoshop/i },
  { id: 'edu', label: 'Giáo dục / Đào tạo', pattern: /giáo viên|giảng viên|đào tạo|ielts|trợ giảng/i },
  { id: 'ops', label: 'Logistics / Sản xuất', pattern: /logistics|chuỗi cung ứng|kho|xây dựng|kỹ sư|cơ khí|nông nghiệp|y tế/i },
];

const JOB_TYPE_LABELS: Record<string, string> = {
  full_time: 'Toàn thời gian',
  part_time: 'Bán thời gian',
  remote: 'Làm từ xa (Remote)',
  hybrid: 'Hybrid (Linh hoạt)',
  internship: 'Thực tập sinh',
};

const formatSalary = (min?: number, max?: number, currency = 'VND') => {
  if (!min && !max) return 'Thương lượng';
  if (currency === 'VND') {
    const minM = min ? `${(min / 1000000).toFixed(0)} triệu` : '';
    const maxM = max ? `${(max / 1000000).toFixed(0)} triệu` : '';
    if (minM && maxM) return `${minM} - ${maxM}`;
    return `${minM || maxM}`;
  }
  return `$${min || 0} - $${max || 0}`;
};

/**
 * Consumer job-search home page inspired by ITviec:
 * - Hero Search with Location selector + Keyword + Popular Skill tags
 * - Featured Companies ("Nhà tuyển dụng hàng đầu")
 * - Split-pane Job List (left) + Live Job Detail & 1-Click Apply (right)
 */
export const UserHomePage: React.FC = () => {
  const { user, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const { data: jobs = [], isLoading: jobsLoading } = useJobs();
  const { data: cvs = [] } = useCandidateCVs(user?.id);
  const { invalidateApplications } = useInvalidateQueries();

  const [companies, setCompanies] = useState<Company[]>([]);
  const [keyword, setKeyword] = useState('');
  const [locationFilter, setLocationFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [industryFilter, setIndustryFilter] = useState('all');
  const [companyFilter, setCompanyFilter] = useState<string | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [savedJobIds, setSavedJobIds] = useState<Set<string>>(new Set());
  const [onlySaved, setOnlySaved] = useState(false);
  const [recommendedJobs, setRecommendedJobs] = useState<
    Array<{ job: Job; overallScore: number; matchedSkills: string[]; aiExplanation: string }>
  >([]);
  const [alertKeywords, setAlertKeywords] = useState('');
  const [alertMsg, setAlertMsg] = useState<string | null>(null);
  const [isSubscribingAlert, setIsSubscribingAlert] = useState(false);

  const handleSubscribeAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      navigate('/login');
      return;
    }
    if (!alertKeywords.trim()) return;
    setIsSubscribingAlert(true);
    setAlertMsg(null);
    try {
      const res = await apiService.createJobAlert({
        keywords: alertKeywords.trim(),
        location: locationFilter,
        email: user?.email,
      });
      setAlertMsg(res.message);
      setAlertKeywords('');
    } catch {
      setAlertMsg('Không thể đăng ký thông báo lúc này.');
    } finally {
      setIsSubscribingAlert(false);
    }
  };

  // 1-Click Apply Modal
  const [showApplyModal, setShowApplyModal] = useState(false);
  const [selectedCvId, setSelectedCvId] = useState('');
  const [coverLetter, setCoverLetter] = useState('');
  const [isApplying, setIsApplying] = useState(false);
  const [isDraftingCover, setIsDraftingCover] = useState(false);
  const [applyFeedback, setApplyFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    apiService.getCompanies().then(setCompanies).catch(() => {});
  }, []);

  useEffect(() => {
    if (isAuthenticated) {
      apiService
        .getSavedJobs()
        .then((list) => setSavedJobIds(new Set(list.map((j) => j.id))))
        .catch(() => {});
    } else {
      setSavedJobIds(new Set());
      setOnlySaved(false);
      setRecommendedJobs([]);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated && cvs.some((c) => c.extractionStatus === 'completed')) {
      apiService.getRecommendedJobs(selectedCvId || undefined, 4).then(setRecommendedJobs).catch(() => {});
    }
  }, [isAuthenticated, cvs, selectedCvId]);

  const handleToggleSaveJob = async (jobId: string) => {
    if (!isAuthenticated) {
      navigate('/login');
      return;
    }
    try {
      const res = await apiService.toggleSaveJob(jobId);
      setSavedJobIds((prev) => {
        const next = new Set(prev);
        if (res.saved) next.add(jobId);
        else next.delete(jobId);
        return next;
      });
    } catch {
      // ignore network error
    }
  };

  useEffect(() => {
    if (cvs.length > 0 && !selectedCvId) {
      const primary = cvs.find((c) => c.isPrimary) || cvs[0];
      setSelectedCvId(primary.id);
    }
  }, [cvs, selectedCvId]);

  const publishedJobs = useMemo(
    () => jobs.filter((j) => j.status === 'published'),
    [jobs]
  );

  const filteredJobs = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    const activeCat = INDUSTRY_CATEGORIES.find((c) => c.id === industryFilter);
    return publishedJobs.filter((job) => {
      if (onlySaved && !savedJobIds.has(job.id)) return false;
      if (companyFilter && job.companyId !== companyFilter) return false;
      if (typeFilter !== 'all' && job.jobType !== typeFilter) return false;
      if (activeCat?.pattern) {
        const hay = `${job.title} ${job.description} ${(job.requiredSkills || []).join(' ')}`;
        if (!activeCat.pattern.test(hay)) return false;
      }
      if (locationFilter !== 'all') {
        const loc = job.location.toLowerCase();
        if (!loc.includes(locationFilter.toLowerCase())) return false;
      }
      if (!q) return true;
      return (
        job.title.toLowerCase().includes(q) ||
        job.companyName.toLowerCase().includes(q) ||
        job.description.toLowerCase().includes(q) ||
        (job.requiredSkills || []).some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [publishedJobs, keyword, locationFilter, typeFilter, industryFilter, companyFilter, onlySaved, savedJobIds]);

  const selectedJob: Job | undefined = useMemo(() => {
    if (filteredJobs.length === 0) return undefined;
    return filteredJobs.find((j) => j.id === selectedJobId) || filteredJobs[0];
  }, [filteredJobs, selectedJobId]);

  const companyJobCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const j of publishedJobs) {
      map[j.companyId] = (map[j.companyId] || 0) + 1;
    }
    return map;
  }, [publishedJobs]);

  const handleOpenApply = () => {
    if (!isAuthenticated) {
      navigate('/login');
      return;
    }
    setApplyFeedback(null);
    setShowApplyModal(true);
  };

  const handleDraftCoverLetterWithAI = async () => {
    if (!selectedJob || !selectedCvId) return;
    setIsDraftingCover(true);
    try {
      const review = await apiService.reviewCVWithAI(selectedCvId, selectedJob.id);
      if (review.suggestedCoverLetter) {
        setCoverLetter(review.suggestedCoverLetter);
      }
    } catch {
      setApplyFeedback({
        ok: false,
        msg: 'Không thể tạo thư giới thiệu AI từ CV này (có thể CV chưa trích xuất xong).',
      });
    } finally {
      setIsDraftingCover(false);
    }
  };

  const handleSubmitApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedJob) return;
    if (!selectedCvId) {
      setApplyFeedback({
        ok: false,
        msg: 'Bạn chưa có CV nào. Hãy bấm "Tải CV mới" để tải lên chỉ trong 10 giây.',
      });
      return;
    }
    setIsApplying(true);
    setApplyFeedback(null);
    try {
      await apiService.applyToJob(selectedJob.id, selectedCvId, coverLetter);
      invalidateApplications();
      setApplyFeedback({
        ok: true,
        msg: `Đã gửi hồ sơ ứng tuyển vị trí "${selectedJob.title}" thành công!`,
      });
      setCoverLetter('');
    } catch (err: any) {
      setApplyFeedback({
        ok: false,
        msg: err?.response?.data?.detail || err?.message || 'Không thể gửi đơn lúc này.',
      });
    } finally {
      setIsApplying(false);
    }
  };

  const firstName = user?.fullName ? user.fullName.split('(')[0].trim() : 'Bạn';

  return (
    <div>
      {/* ITviec-style Dark Navy Hero Search Section */}
      <section className="bg-gradient-to-br from-signal-navy via-[#0f2440] to-signal-navy-dark text-white py-10 sm:py-12 border-b border-signal-navy-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
          <div className="max-w-3xl">
            <h1 className="font-heading text-2xl sm:text-4xl font-bold tracking-tight">
              {publishedJobs.length} Việc Làm Chất Lượng Dành Cho {firstName}
            </h1>
            <p className="text-sm sm:text-base text-slate-300 mt-2">
              Tìm việc theo kỹ năng, công ty hoặc địa điểm — xem chi tiết và nộp CV chỉ trong 1 màn hình.
            </p>
          </div>

          {/* Search Bar: Location + Keyword */}
          <div className="bg-white p-2 rounded-2xl shadow-lg flex flex-col md:flex-row gap-2 max-w-5xl">
            <div className="flex items-center gap-2 px-3 py-2 md:w-56 border-b md:border-b-0 md:border-r border-slate-200">
              <MapPin className="w-4 h-4 text-signal-slate shrink-0" />
              <select
                value={locationFilter}
                onChange={(e) => setLocationFilter(e.target.value)}
                className="w-full bg-transparent text-sm font-medium text-signal-navy focus:outline-none cursor-pointer"
              >
                <option value="all">Tất cả thành phố</option>
                <option value="Hồ Chí Minh">TP. Hồ Chí Minh</option>
                <option value="Hà Nội">Hà Nội</option>
                <option value="Đà Nẵng">Đà Nẵng</option>
                <option value="Remote">Remote</option>
              </select>
            </div>

            <div className="flex-1 flex items-center gap-2 px-3 py-2">
              <Search className="w-4 h-4 text-signal-slate shrink-0" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="Nhập từ khóa theo kỹ năng, chức vụ, công ty..."
                className="w-full bg-transparent text-sm text-signal-navy placeholder:text-slate-400 focus:outline-none"
              />
            </div>

            <Button
              variant="lime"
              size="lg"
              onClick={() => {
                const el = document.getElementById('job-explorer-section');
                el?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="rounded-xl md:px-8"
            >
              Tìm kiếm
            </Button>
          </div>

          {/* Popular Skill Tags (ITviec style) */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-300 font-medium mr-1">Gợi ý cho bạn:</span>
            {POPULAR_TAGS.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setKeyword(tag)}
                className={`px-3 py-1 rounded-full border transition-colors ${
                  keyword.toLowerCase() === tag.toLowerCase()
                    ? 'bg-signal-lime text-signal-navy border-signal-lime font-semibold'
                    : 'bg-signal-navy-light text-slate-200 border-signal-navy-border hover:border-signal-lime/60'
                }`}
              >
                {tag}
              </button>
            ))}
            {(keyword || companyFilter || locationFilter !== 'all' || typeFilter !== 'all' || industryFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setKeyword('');
                  setLocationFilter('all');
                  setTypeFilter('all');
                  setIndustryFilter('all');
                  setCompanyFilter(null);
                }}
                className="px-3 py-1 rounded-full text-signal-coral hover:underline font-medium"
              >
                Xóa bộ lọc
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Main Content Container */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-10">
        {/* Top Employers Strip (ITviec "Nhà tuyển dụng hàng đầu") */}
        {companies.length > 0 && (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-heading text-xl font-bold text-signal-navy">
                Nhà tuyển dụng hàng đầu
              </h2>
              {companyFilter && (
                <button
                  type="button"
                  onClick={() => setCompanyFilter(null)}
                  className="text-xs font-semibold text-signal-navy hover:underline"
                >
                  Hiện tất cả công ty
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
              {companies.slice(0, 6).map((comp) => {
                const count = companyJobCounts[comp.id] || 0;
                const active = companyFilter === comp.id;
                return (
                  <button
                    key={comp.id}
                    type="button"
                    onClick={() => setCompanyFilter(active ? null : comp.id)}
                    className={`text-left p-4 rounded-2xl border bg-white transition-all flex flex-col justify-between gap-3 ${
                      active
                        ? 'border-signal-navy ring-2 ring-signal-lime shadow-md'
                        : 'border-slate-200 hover:border-slate-300 hover:shadow-sm'
                    }`}
                  >
                    <div className="w-11 h-11 rounded-xl bg-signal-navy text-signal-lime flex items-center justify-center">
                      <Building2 className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="font-heading font-bold text-sm text-signal-navy line-clamp-1">
                        {comp.name}
                      </div>
                      <div className="text-[11px] text-signal-slate truncate">{comp.industry}</div>
                      <div className="text-xs font-semibold text-emerald-700 mt-1.5">
                        {count} việc đang tuyển
                      </div>
                      <span
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`/user/companies/${comp.id}`);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-signal-navy hover:underline mt-1"
                      >
                        Hồ sơ & Đánh giá <ExternalLink className="w-3 h-3" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Proactive AI Auto-Match Strip (when user has a completed CV) */}
        {isAuthenticated && recommendedJobs.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-[#5942be]" />
                <h2 className="font-heading text-lg font-bold text-signal-navy">
                  Việc làm hợp nhất với CV của bạn (AI Auto-Match)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => navigate('/user/matching')}
                className="text-xs font-semibold text-signal-navy hover:underline"
              >
                Phân tích chi tiết →
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {recommendedJobs.map((rec) => (
                <button
                  key={rec.job.id}
                  type="button"
                  onClick={() => {
                    setSelectedJobId(rec.job.id);
                    const el = document.getElementById('job-explorer-section');
                    el?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="text-left p-4 rounded-2xl border border-[#5942be]/25 bg-gradient-to-br from-white to-[#f6f3ff] hover:border-[#5942be] transition-all space-y-2 shadow-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#5942be] text-white">
                      Hợp {Math.round(rec.overallScore)}%
                    </span>
                    <span className="text-[11px] text-signal-slate truncate">{rec.job.location}</span>
                  </div>
                  <div className="font-heading font-bold text-sm text-signal-navy line-clamp-1">
                    {rec.job.title}
                  </div>
                  <div className="text-xs text-signal-slate line-clamp-1">{rec.job.companyName}</div>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Split-Pane Job Browser (ITviec + TuyenDung43 multi-industry UX) */}
        <section id="job-explorer-section" className="space-y-4">
          {/* Multi-industry category strip (TuyenDung43 style) */}
          <div className="flex flex-wrap items-center gap-2">
            {INDUSTRY_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setIndustryFilter(cat.id)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                  industryFilter === cat.id
                    ? 'bg-signal-lime text-signal-navy border-signal-lime shadow-sm'
                    : 'bg-white text-signal-slate border-slate-200 hover:border-signal-navy/40'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-heading text-xl font-bold text-signal-navy">
                {filteredJobs.length} việc làm phù hợp
              </h2>
              <p className="text-xs text-signal-slate">
                Bấm vào một công việc bên trái để xem mô tả chi tiết và ứng tuyển ngay bên phải.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAuthenticated && (
                <button
                  type="button"
                  onClick={() => setOnlySaved((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                    onlySaved
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-white text-rose-600 border-rose-200 hover:border-rose-400'
                  }`}
                >
                  <Heart className={`w-3.5 h-3.5 ${onlySaved ? 'fill-white' : ''}`} />
                  Đã lưu ({savedJobIds.size})
                </button>
              )}
              {[
                { val: 'all', label: 'Tất cả' },
                { val: 'full_time', label: 'Toàn thời gian' },
                { val: 'remote', label: 'Remote' },
                { val: 'hybrid', label: 'Hybrid' },
                { val: 'internship', label: 'Thực tập' },
              ].map((tab) => (
                <button
                  key={tab.val}
                  type="button"
                  onClick={() => setTypeFilter(tab.val)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                    typeFilter === tab.val
                      ? 'bg-signal-navy text-white border-signal-navy'
                      : 'bg-white text-signal-slate border-slate-200 hover:border-signal-navy/40'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {jobsLoading ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-signal-slate">
              Đang tải danh sách việc làm...
            </div>
          ) : filteredJobs.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
              <p className="text-sm text-signal-slate">
                Không tìm thấy việc làm nào khớp với bộ lọc hiện tại.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setKeyword('');
                  setLocationFilter('all');
                  setTypeFilter('all');
                  setCompanyFilter(null);
                }}
              >
                Xem lại toàn bộ việc làm
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Column: Job List */}
              <div className="lg:col-span-5 space-y-3 max-h-[75vh] overflow-y-auto pr-1">
                {filteredJobs.map((job) => {
                  const isSelected = selectedJob?.id === job.id;
                  return (
                    <button
                      key={job.id}
                      type="button"
                      onClick={() => setSelectedJobId(job.id)}
                      className={`w-full text-left p-5 rounded-2xl border bg-white transition-all space-y-3 ${
                        isSelected
                          ? 'border-signal-navy ring-2 ring-signal-lime shadow-md'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-heading font-bold text-base text-signal-navy leading-snug">
                            {job.title}
                          </h3>
                          <p className="text-xs font-medium text-signal-slate mt-0.5">
                            {job.companyName}
                          </p>
                        </div>
                        <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                          {formatSalary(job.salaryMin, job.salaryMax, job.currency)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-signal-slate">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5" /> {job.location}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Briefcase className="w-3.5 h-3.5" />{' '}
                          {JOB_TYPE_LABELS[job.jobType] || job.jobType}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {(job.requiredSkills || []).slice(0, 4).map((sk) => (
                          <SkillBadge key={sk} name={sk} size="sm" variant="default" />
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Right Column: Sticky Job Detail + Instant Apply (ITviec style) */}
              {selectedJob && (
                <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm lg:sticky lg:top-20 space-y-6">
                  <div className="pb-5 border-b border-slate-100 space-y-4">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <button
                          type="button"
                          onClick={() => navigate(`/user/companies/${selectedJob.companyId}`)}
                          className="text-xs font-semibold uppercase tracking-wider text-signal-slate hover:text-signal-navy hover:underline inline-flex items-center gap-1"
                        >
                          <span>{selectedJob.companyName}</span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                        <h3 className="font-heading text-2xl font-bold text-signal-navy mt-1">
                          {selectedJob.title}
                        </h3>
                      </div>
                      <div className="w-12 h-12 rounded-2xl bg-signal-navy text-signal-lime flex items-center justify-center shrink-0">
                        <Building2 className="w-6 h-6" />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-signal-slate">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                        <DollarSign className="w-4 h-4" />
                        {formatSalary(selectedJob.salaryMin, selectedJob.salaryMax, selectedJob.currency)}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="w-4 h-4" /> {selectedJob.location}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="w-4 h-4" />{' '}
                        {JOB_TYPE_LABELS[selectedJob.jobType] || selectedJob.jobType}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-3 pt-1">
                      <Button
                        variant="lime"
                        size="md"
                        className="flex-1 sm:flex-none px-8"
                        onClick={handleOpenApply}
                        icon={<Send className="w-4 h-4 text-signal-navy" />}
                      >
                        Ứng tuyển ngay
                      </Button>
                      <Button
                        variant="outline"
                        size="md"
                        onClick={() => navigate('/user/matching')}
                        icon={<Sparkles className="w-4 h-4 text-[#5942be]" />}
                      >
                        Kiểm tra độ hợp CV
                      </Button>
                      <Button
                        variant="outline"
                        size="md"
                        onClick={() => handleToggleSaveJob(selectedJob.id)}
                        icon={
                          <Heart
                            className={`w-4 h-4 ${
                              savedJobIds.has(selectedJob.id)
                                ? 'fill-rose-500 text-rose-500'
                                : 'text-slate-500'
                            }`}
                          />
                        }
                      >
                        {savedJobIds.has(selectedJob.id) ? 'Đã lưu' : 'Lưu tin'}
                      </Button>
                    </div>
                  </div>

                  {/* Skills */}
                  <div>
                    <h4 className="text-xs font-bold uppercase text-signal-slate mb-2">
                      Kỹ năng yêu cầu
                    </h4>
                    <div className="flex flex-wrap gap-2">
                      {(selectedJob.requiredSkills || []).map((sk) => (
                        <SkillBadge key={sk} name={sk} size="sm" variant="default" />
                      ))}
                    </div>
                  </div>

                  {/* Description, Requirements, Benefits */}
                  <div className="space-y-4 max-h-[42vh] overflow-y-auto pr-2 text-sm text-slate-700 leading-relaxed">
                    <div>
                      <h4 className="font-heading font-bold text-base text-signal-navy mb-1">
                        Mô tả công việc
                      </h4>
                      <p className="whitespace-pre-line">{selectedJob.description}</p>
                    </div>

                    <div>
                      <h4 className="font-heading font-bold text-base text-signal-navy mb-1">
                        Yêu cầu ứng viên
                      </h4>
                      <p className="whitespace-pre-line">{selectedJob.requirements}</p>
                    </div>

                    {selectedJob.benefits && (
                      <div>
                        <h4 className="font-heading font-bold text-base text-signal-navy mb-1">
                          Quyền lợi & Phúc lợi
                        </h4>
                        <p className="whitespace-pre-line">{selectedJob.benefits}</p>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Job Alert Subscription Strip */}
        <section className="bg-signal-navy text-white rounded-3xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="font-heading font-bold text-lg text-signal-lime">
              Nhận thông báo việc làm phù hợp (Job Alert)
            </h3>
            <p className="text-xs text-slate-300">
              Nhập ngành nghề hoặc kỹ năng bạn quan tâm để nhận thông báo ngay khi có tin tuyển dụng mới.
            </p>
            {alertMsg && <p className="text-xs font-semibold text-signal-lime pt-1">{alertMsg}</p>}
          </div>
          <form onSubmit={handleSubscribeAlert} className="flex flex-col sm:flex-row gap-2 w-full lg:w-auto">
            <input
              type="text"
              required
              value={alertKeywords}
              onChange={(e) => setAlertKeywords(e.target.value)}
              placeholder="VD: Kế toán tổng hợp, ReactJS, Marketing..."
              className="px-4 py-2.5 text-xs bg-white text-signal-navy rounded-xl min-w-[260px] focus:outline-none"
            />
            <Button type="submit" variant="lime" size="sm" isLoading={isSubscribingAlert}>
              Đăng ký nhận tin
            </Button>
          </form>
        </section>
      </div>

      {/* Simple 1-Click Apply Modal */}
      <Modal
        isOpen={showApplyModal}
        onClose={() => setShowApplyModal(false)}
        title={selectedJob ? `Ứng tuyển: ${selectedJob.title}` : 'Ứng tuyển việc làm'}
        subtitle={selectedJob?.companyName}
        maxWidth="md"
      >
        <form onSubmit={handleSubmitApply} className="space-y-4">
          {applyFeedback && (
            <div
              className={`p-3.5 rounded-xl text-xs flex items-start gap-2.5 ${
                applyFeedback.ok
                  ? 'bg-signal-mint/15 border border-signal-mint/40 text-teal-800'
                  : 'bg-signal-coral/10 border border-signal-coral/30 text-signal-coral'
              }`}
            >
              {applyFeedback.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{applyFeedback.msg}</span>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold uppercase text-signal-slate">
                Chọn CV của bạn
              </label>
              <button
                type="button"
                onClick={() => {
                  setShowApplyModal(false);
                  navigate('/user/cvs');
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-signal-navy hover:underline"
              >
                <Upload className="w-3.5 h-3.5" /> Tải CV mới
              </button>
            </div>

            {cvs.length > 0 ? (
              <select
                value={selectedCvId}
                onChange={(e) => setSelectedCvId(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
              >
                {cvs.map((cv) => (
                  <option key={cv.id} value={cv.id}>
                    {cv.fileName} {cv.isPrimary ? '(CV chính)' : ''}
                  </option>
                ))}
              </select>
            ) : (
              <div className="p-4 rounded-xl bg-signal-offwhite border border-slate-200 text-xs text-signal-slate flex items-center justify-between gap-2">
                <span>Bạn chưa tải CV nào lên hệ thống.</span>
                <Button
                  type="button"
                  variant="lime"
                  size="sm"
                  onClick={() => {
                    setShowApplyModal(false);
                    navigate('/user/cvs');
                  }}
                >
                  Tải CV ngay
                </Button>
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold uppercase text-signal-slate">
                Lời nhắn gửi nhà tuyển dụng (không bắt buộc)
              </label>
              {selectedCvId && (
                <button
                  type="button"
                  disabled={isDraftingCover}
                  onClick={handleDraftCoverLetterWithAI}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#5942be] hover:underline disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {isDraftingCover ? 'AI đang viết...' : 'AI viết giúp lời nhắn'}
                </button>
              )}
            </div>
            <textarea
              rows={3}
              value={coverLetter}
              onChange={(e) => setCoverLetter(e.target.value)}
              placeholder="Giới thiệu ngắn gọn về kinh nghiệm hoặc mong muốn của bạn..."
              className="w-full px-3.5 py-2.5 text-sm bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setShowApplyModal(false)}>
              Đóng
            </Button>
            <Button
              type="submit"
              variant="lime"
              size="sm"
              isLoading={isApplying}
              disabled={cvs.length === 0}
            >
              Gửi hồ sơ ứng tuyển
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
