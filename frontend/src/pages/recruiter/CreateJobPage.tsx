import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { apiService } from '../../services/api';
import { UrlExtractedJob } from '../../types';
import { useInvalidateQueries } from '../../hooks/useQueries';
import { PageHeader } from '../../components/layout/PageHeader';
import { Button } from '../../components/ui/Button';
import { SkillBadge } from '../../components/ui/SkillBadge';
import { Sparkles, ArrowLeft, AlertCircle, Link2 } from 'lucide-react';

export const CreateJobPage: React.FC = () => {
  const navigate = useNavigate();
  const locationState = useLocation().state as { extractedJob?: UrlExtractedJob } | null;
  const { invalidateJobs } = useInvalidateQueries();
  const [title, setTitle] = useState('');
  const [jobType, setJobType] = useState('full_time');
  const [location, setLocation] = useState('TP. Hồ Chí Minh');
  const [salaryMin, setSalaryMin] = useState('25000000');
  const [salaryMax, setSalaryMax] = useState('45000000');
  const [experienceLevel, setExperienceLevel] = useState('mid');
  const [description, setDescription] = useState('');
  const [requirements, setRequirements] = useState('');
  const [benefits, setBenefits] = useState('');
  const [quickUrl, setQuickUrl] = useState('');
  const [isQueryingUrl, setIsQueryingUrl] = useState(false);
  const [isDraftingAI, setIsDraftingAI] = useState(false);

  // Skills
  const [requiredSkills, setRequiredSkills] = useState<string[]>(['ReactJS', 'TypeScript', 'FastAPI']);
  const [newSkillInput, setNewSkillInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const applyExtractedJob = (data: UrlExtractedJob) => {
    setTitle(data.title || '');
    setJobType(data.jobType || 'full_time');
    setLocation(data.location || 'TP. Hồ Chí Minh');
    if (data.salaryMin) setSalaryMin(String(data.salaryMin));
    if (data.salaryMax) setSalaryMax(String(data.salaryMax));
    setExperienceLevel(data.experienceLevel || 'mid');
    setDescription(data.description || '');
    setRequirements(data.requirements || '');
    setBenefits(data.benefits || '');
    if (data.requiredSkills?.length) setRequiredSkills(data.requiredSkills);
  };

  useEffect(() => {
    if (locationState?.extractedJob) {
      applyExtractedJob(locationState.extractedJob);
    }
  }, [locationState]);

  const handleQuickQueryUrl = async () => {
    if (!quickUrl.trim()) return;
    setSubmitError(null);
    setIsQueryingUrl(true);
    try {
      const data = await apiService.extractJobFromUrl(quickUrl);
      applyExtractedJob(data);
    } catch (err: any) {
      setSubmitError(
        err?.response?.data?.detail ||
          'Không thể truy vấn dữ liệu từ Link này. Vui lòng kiểm tra lại URL.'
      );
    } finally {
      setIsQueryingUrl(false);
    }
  };

  const handleAIDraftJob = async () => {
    if (!title.trim()) {
      setSubmitError('Vui lòng nhập Tiêu đề Vị trí tuyển dụng trước khi nhờ AI soạn nội dung.');
      return;
    }
    setSubmitError(null);
    setIsDraftingAI(true);
    try {
      const draft = await apiService.draftJobWithAI({
        title,
        experienceLevel,
        keywords: requiredSkills,
      });
      setDescription(draft.description);
      setRequirements(draft.requirements);
      setBenefits(draft.benefits);
      if (draft.requiredSkills.length > 0) {
        setRequiredSkills(draft.requiredSkills);
      }
    } catch (err: any) {
      setSubmitError(err?.response?.data?.detail || 'Không thể tạo bản nháp JD bằng AI.');
    } finally {
      setIsDraftingAI(false);
    }
  };

  const handleAddSkill = () => {
    if (newSkillInput.trim() && !requiredSkills.includes(newSkillInput.trim())) {
      setRequiredSkills([...requiredSkills, newSkillInput.trim()]);
      setNewSkillInput('');
    }
  };

  const handleRemoveSkill = (skillToRemove: string) => {
    setRequiredSkills(requiredSkills.filter(s => s !== skillToRemove));
  };

  const handleAiSuggestSkills = () => {
    const text = `${title} ${description} ${requirements}`.toLowerCase();
    let suggestions = ['Docker', 'PostgreSQL', 'Git', 'RESTful API'];
    if (/kế toán|tài chính|kiểm toán|thuế/.test(text)) {
      suggestions = ['Kế toán tổng hợp', 'MISA', 'Excel', 'Báo cáo tài chính', 'Kế toán thuế'];
    } else if (/marketing|seo|content|ads|media/.test(text)) {
      suggestions = ['SEO', 'Google Analytics', 'Content Marketing', 'Facebook Ads', 'Copywriting'];
    } else if (/nhân sự|hr|tuyển dụng|c&b/.test(text)) {
      suggestions = ['Tuyển dụng', 'HRBP', 'Luật lao động', 'Tính lương', 'C&B'];
    } else if (/thiết kế|design|ui|ux|figma/.test(text)) {
      suggestions = ['Figma', 'UI/UX', 'Photoshop', 'Illustrator'];
    } else if (/ai|machine learning|llm|nlp|data/.test(text)) {
      suggestions = ['Python', 'PyTorch', 'LLMs', 'RAG', 'pgvector', 'FastAPI'];
    } else if (/frontend|react|vue/.test(text)) {
      suggestions = ['ReactJS', 'TypeScript', 'Tailwind CSS', 'Git'];
    }
    const merged = Array.from(new Set([...requiredSkills, ...suggestions]));
    setRequiredSkills(merged);
  };

  const handleSubmit = async (status: 'published' | 'draft' | 'pending_approval') => {
    setSubmitError(null);
    if (!title.trim() || !description.trim() || !requirements.trim()) {
      setSubmitError('Vui lòng điền đầy đủ Tiêu đề, Mô tả và Yêu cầu công việc.');
      return;
    }
    const minVal = salaryMin ? Number(salaryMin) : undefined;
    const maxVal = salaryMax ? Number(salaryMax) : undefined;
    if (minVal && maxVal && minVal > maxVal) {
      setSubmitError('Mức lương tối thiểu không được lớn hơn mức lương tối đa.');
      return;
    }

    setIsSubmitting(true);
    try {
      await apiService.createJob({
        title: title.trim(),
        jobType: jobType as any,
        location: location.trim(),
        salaryMin: minVal,
        salaryMax: maxVal,
        experienceLevel: experienceLevel as any,
        description: description.trim(),
        requirements: requirements.trim(),
        benefits: benefits.trim(),
        status,
        requiredSkills,
        preferredSkills: ['Docker', 'Git'],
      });
      invalidateJobs();
      navigate('/recruiter/jobs');
    } catch (err: any) {
      setSubmitError(err?.response?.data?.detail || 'Không thể đăng tin tuyển dụng. Vui lòng thử lại.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex items-center gap-2 mb-2">
        <button
          onClick={() => navigate('/recruiter/jobs')}
          className="inline-flex items-center gap-1.5 text-xs text-signal-slate hover:text-signal-navy font-semibold"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Quay lại danh sách tin
        </button>
      </div>

      <PageHeader
        title="Đăng Tin Tuyển dụng Mới (JD)"
        subtitle="Hệ thống sẽ tự động đối sánh kỹ năng và lập chỉ mục Vector Embedding bằng Gemini AI để tối ưu ứng viên phù hợp."
      />

      {/* Quick Link Auto-Fill Bar */}
      <div className="bg-signal-navy text-white p-5 rounded-2xl border border-signal-navy-border flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-signal-lime shrink-0">
          <Link2 className="w-4 h-4" />
          <span>Nhập nhanh từ Link:</span>
        </div>
        <input
          type="text"
          value={quickUrl}
          onChange={(e) => setQuickUrl(e.target.value)}
          placeholder="Dán link tin tuyển dụng thực tế để AI tự điền form..."
          className="flex-1 px-3.5 py-2 text-xs rounded-xl bg-signal-navy-light border border-signal-navy-border text-white placeholder:text-slate-400 focus:outline-none focus:border-signal-lime"
        />
        <Button
          type="button"
          variant="lime"
          size="sm"
          isLoading={isQueryingUrl}
          onClick={handleQuickQueryUrl}
          icon={<Sparkles className="w-3.5 h-3.5 text-signal-navy" />}
        >
          {isQueryingUrl ? 'Đang lấy...' : 'Tự động điền'}
        </Button>
      </div>

      <div className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200/80 shadow-sm space-y-6">
        {submitError && (
          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{submitError}</span>
          </div>
        )}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="block text-xs font-semibold uppercase text-signal-slate">
              Tiêu đề Vị trí tuyển dụng *
            </label>
            <button
              type="button"
              disabled={isDraftingAI}
              onClick={handleAIDraftJob}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#5942be] hover:underline disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {isDraftingAI ? 'AI đang soạn JD...' : 'AI Soạn toàn bộ JD từ tiêu đề'}
            </button>
          </div>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ví dụ: Senior Backend Developer (Python / FastAPI)"
            className="w-full bg-signal-offwhite text-sm font-semibold rounded-xl px-4 py-3 border border-slate-200 focus:outline-none focus:border-signal-navy focus:bg-white"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold uppercase text-signal-slate mb-1.5">
              Hình thức làm việc
            </label>
            <select
              value={jobType}
              onChange={(e) => setJobType(e.target.value)}
              className="w-full bg-signal-offwhite text-sm rounded-xl px-4 py-2.5 border border-slate-200 focus:outline-none focus:border-signal-navy"
            >
              <option value="full_time">Toàn thời gian (Full-time)</option>
              <option value="hybrid">Hybrid (Linh hoạt)</option>
              <option value="remote">Làm việc từ xa (Remote)</option>
              <option value="part_time">Bán thời gian</option>
              <option value="internship">Thực tập sinh</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-signal-slate mb-1.5">
              Địa điểm làm việc
            </label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="TP. Hồ Chí Minh"
              className="w-full bg-signal-offwhite text-sm rounded-xl px-4 py-2.5 border border-slate-200 focus:outline-none focus:border-signal-navy"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-signal-slate mb-1.5">
              Cấp bậc kinh nghiệm
            </label>
            <select
              value={experienceLevel}
              onChange={(e) => setExperienceLevel(e.target.value)}
              className="w-full bg-signal-offwhite text-sm rounded-xl px-4 py-2.5 border border-slate-200 focus:outline-none focus:border-signal-navy"
            >
              <option value="entry">Entry / Fresher</option>
              <option value="junior">Junior (1-2 năm)</option>
              <option value="mid">Middle (2-4 năm)</option>
              <option value="senior">Senior (4+ năm)</option>
              <option value="lead">Lead / Architect</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold uppercase text-signal-slate mb-1.5">
              Mức lương tối thiểu (VND)
            </label>
            <input
              type="number"
              value={salaryMin}
              onChange={(e) => setSalaryMin(e.target.value)}
              className="w-full bg-signal-offwhite text-sm rounded-xl px-4 py-2.5 border border-slate-200 focus:outline-none focus:border-signal-navy"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-signal-slate mb-1.5">
              Mức lương tối đa (VND)
            </label>
            <input
              type="number"
              value={salaryMax}
              onChange={(e) => setSalaryMax(e.target.value)}
              className="w-full bg-signal-offwhite text-sm rounded-xl px-4 py-2.5 border border-slate-200 focus:outline-none focus:border-signal-navy"
            />
          </div>
        </div>

        {/* AI Skills Selector */}
        <div className="p-5 rounded-2xl bg-signal-offwhite border border-slate-200/80 space-y-3">
          <div className="flex items-center justify-between">
            <label className="block text-xs font-semibold uppercase text-signal-navy">
              Kỹ năng yêu cầu bắt buộc (Hard Skills)
            </label>
            <button
              type="button"
              onClick={handleAiSuggestSkills}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#5942be] hover:underline"
            >
              <Sparkles className="w-3.5 h-3.5" />
              AI Gợi ý kỹ năng tự động
            </button>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newSkillInput}
              onChange={(e) => setNewSkillInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleAddSkill())}
              placeholder="Nhập kỹ năng rồi bấm Thêm (e.g. PyTorch, Docker)..."
              className="flex-1 bg-white text-xs rounded-xl px-4 py-2 border border-slate-200 focus:outline-none focus:border-signal-navy"
            />
            <Button type="button" variant="soft" size="sm" onClick={handleAddSkill}>
              Thêm
            </Button>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            {requiredSkills.map((sk) => (
              <SkillBadge
                key={sk}
                name={sk}
                variant="default"
                onRemove={() => handleRemoveSkill(sk)}
              />
            ))}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase text-signal-slate mb-1.5">
            Mô tả công việc (Job Description) *
          </label>
          <textarea
            rows={4}
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Mô tả trách nhiệm cốt lõi, dự án tham gia, quy mô nhóm..."
            className="w-full bg-signal-offwhite text-sm rounded-xl p-3 border border-slate-200 focus:outline-none focus:border-signal-navy"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase text-signal-slate mb-1.5">
            Yêu cầu ứng viên (Requirements) *
          </label>
          <textarea
            rows={4}
            required
            value={requirements}
            onChange={(e) => setRequirements(e.target.value)}
            placeholder="Yêu cầu về năm kinh nghiệm, học vấn, kỹ năng chuyên sâu..."
            className="w-full bg-signal-offwhite text-sm rounded-xl p-3 border border-slate-200 focus:outline-none focus:border-signal-navy"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase text-signal-slate mb-1.5">
            Chế độ đãi ngộ & Quyền lợi (Benefits)
          </label>
          <textarea
            rows={3}
            value={benefits}
            onChange={(e) => setBenefits(e.target.value)}
            placeholder="Thưởng KPI, bảo hiểm sức khỏe quốc tế, trang thiết bị làm việc..."
            className="w-full bg-signal-offwhite text-sm rounded-xl p-3 border border-slate-200 focus:outline-none focus:border-signal-navy"
          />
        </div>

        <div className="pt-6 border-t border-slate-100 flex items-center justify-between">
          <Button
            type="button"
            variant="ghost"
            onClick={() => handleSubmit('draft')}
          >
            Lưu bản nháp
          </Button>

          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate('/recruiter/jobs')}
            >
              Hủy bỏ
            </Button>
            <Button
              type="button"
              variant="lime"
              isLoading={isSubmitting}
              onClick={() => handleSubmit('published')}
              icon={<Sparkles className="w-4 h-4 text-signal-navy" />}
            >
              Xuất bản tin JD ngay
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
