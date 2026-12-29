import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiService } from '../../services/api';
import { UrlExtractedJob } from '../../types';
import { useInvalidateQueries } from '../../hooks/useQueries';
import { PageHeader } from '../../components/layout/PageHeader';
import { Button } from '../../components/ui/Button';
import { SkillBadge } from '../../components/ui/SkillBadge';
import {
  Link2,
  Sparkles,
  Globe,
  MapPin,
  Briefcase,
  Building2,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';

export const LinkQueryToolPage: React.FC = () => {
  const navigate = useNavigate();
  const { invalidateJobs } = useInvalidateQueries();
  const [urlInput, setUrlInput] = useState('');
  const [isQuerying, setIsQuerying] = useState(false);
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [extracted, setExtracted] = useState<UrlExtractedJob | null>(null);

  const handleQueryUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsQuerying(true);
    try {
      const data = await apiService.extractJobFromUrl(urlInput);
      setExtracted(data);
    } catch (err: any) {
      setExtracted(null);
      setErrorMsg(
        err?.response?.data?.detail ||
          err?.message ||
          'Không thể truy vấn dữ liệu từ đường dẫn này. Vui lòng kiểm tra lại link.'
      );
    } finally {
      setIsQuerying(false);
    }
  };

  const handleSyncRealJobs = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsSyncingAll(true);
    try {
      const res = await apiService.syncRealJobsFromWeb();
      invalidateJobs();
      setSuccessMsg(res.message || 'Đã xóa toàn bộ JD mẫu và đồng bộ JD thực tế đa ngành nghề!');
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.detail || err?.message || 'Không thể đồng bộ JD thực tế từ web.');
    } finally {
      setIsSyncingAll(false);
    }
  };

  const handleSendToCreateJob = () => {
    if (!extracted) return;
    navigate('/recruiter/jobs/new', { state: { extractedJob: extracted } });
  };

  const handlePublishDirectly = async () => {
    if (!extracted) return;
    setErrorMsg(null);
    setIsPublishing(true);
    try {
      await apiService.createJob({
        title: extracted.title,
        jobType: extracted.jobType,
        location: extracted.location,
        salaryMin: extracted.salaryMin,
        salaryMax: extracted.salaryMax,
        experienceLevel: extracted.experienceLevel,
        description: extracted.description,
        requirements: extracted.requirements,
        benefits: extracted.benefits,
        status: 'published',
        requiredSkills: extracted.requiredSkills,
        preferredSkills: extracted.preferredSkills,
      });
      invalidateJobs();
      setSuccessMsg('Đã lưu dữ liệu từ Link thành Tin tuyển dụng mới!');
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.detail || 'Không thể lưu tin tuyển dụng.');
    } finally {
      setIsPublishing(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <PageHeader
        title="Công cụ Truy vấn Dữ liệu Thực tế từ Link"
        subtitle="Chỉ cần dán đường dẫn (URL) trang tuyển dụng hoặc giới thiệu vị trí công khai, AI sẽ tự động đọc và bóc tách thành dữ liệu chuẩn cho Nhà tuyển dụng."
      />

      {/* URL Input Card */}
      <div className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200/80 shadow-sm space-y-4">
        <form onSubmit={handleQueryUrl} className="space-y-3">
          <label className="block text-xs font-semibold uppercase text-signal-slate">
            Đường dẫn trang web cần truy vấn (HTTP / HTTPS)
          </label>
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Link2 className="w-5 h-5 text-slate-400 absolute left-3.5 top-3" />
              <input
                type="text"
                required
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://example.com/tuyen-dung/backend-developer"
                className="w-full pl-11 pr-4 py-2.5 text-sm bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy focus:bg-white"
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              size="md"
              isLoading={isQuerying}
              icon={<Sparkles className="w-4 h-4 text-signal-lime" />}
            >
              {isQuerying ? 'Đang truy vấn...' : 'Truy vấn dữ liệu'}
            </Button>
          </div>
          <p className="text-xs text-signal-slate">
            Hỗ trợ đọc thẻ HTML, OpenGraph, Schema.org JobPosting và bóc tách nội dung tự động bằng Gemini AI.
          </p>
        </form>

        <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-signal-slate">
            <span className="font-semibold text-signal-navy">Đồng bộ hàng loạt đa ngành nghề:</span>{' '}
            Tự động xóa các JD mẫu và lấy tin tuyển dụng thực tế từ trang tuyển dụng công khai (TuyenDung43, Arbeitnow...).
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            isLoading={isSyncingAll}
            onClick={handleSyncRealJobs}
            icon={<RefreshCw className="w-4 h-4 text-signal-navy" />}
          >
            {isSyncingAll ? 'Đang lấy JD thật...' : 'Xóa JD mẫu & Lấy JD thật đa ngành'}
          </Button>
        </div>

        {errorMsg && (
          <div className="p-3.5 rounded-2xl bg-signal-coral/10 border border-signal-coral/30 text-xs text-signal-coral flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div className="p-3.5 rounded-2xl bg-signal-mint/15 border border-signal-mint/40 text-xs text-teal-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
            <Button variant="outline" size="sm" onClick={() => navigate('/recruiter/jobs')}>
              Xem tin tuyển dụng
            </Button>
          </div>
        )}
      </div>

      {/* Extracted Preview Card */}
      {extracted && (
        <div className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200/80 shadow-sm space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-signal-lime/20 text-signal-navy border border-signal-lime/40">
                  Phương thức: {extracted.extractionMethod}
                </span>
                <a
                  href={extracted.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-signal-slate hover:text-signal-navy underline"
                >
                  <Globe className="w-3.5 h-3.5" /> Mở link gốc
                </a>
              </div>
              <h3 className="font-heading text-xl font-bold text-signal-navy pt-1">
                {extracted.title}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleSendToCreateJob}
                icon={<ArrowRight className="w-4 h-4" />}
              >
                Chỉnh sửa & Đăng tin
              </Button>
              <Button
                variant="lime"
                size="sm"
                isLoading={isPublishing}
                onClick={handlePublishDirectly}
                icon={<CheckCircle2 className="w-4 h-4 text-signal-navy" />}
              >
                Lưu thành JD ngay
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div className="p-3.5 rounded-2xl bg-signal-offwhite border border-slate-200/80 flex items-center gap-2.5">
              <Building2 className="w-4 h-4 text-signal-navy shrink-0" />
              <div>
                <span className="text-signal-slate block">Doanh nghiệp nguồn</span>
                <strong className="text-signal-navy">{extracted.companyName || 'Chưa xác định'}</strong>
              </div>
            </div>
            <div className="p-3.5 rounded-2xl bg-signal-offwhite border border-slate-200/80 flex items-center gap-2.5">
              <MapPin className="w-4 h-4 text-signal-navy shrink-0" />
              <div>
                <span className="text-signal-slate block">Địa điểm</span>
                <strong className="text-signal-navy">{extracted.location}</strong>
              </div>
            </div>
            <div className="p-3.5 rounded-2xl bg-signal-offwhite border border-slate-200/80 flex items-center gap-2.5">
              <Briefcase className="w-4 h-4 text-signal-navy shrink-0" />
              <div>
                <span className="text-signal-slate block">Hình thức / Cấp bậc</span>
                <strong className="text-signal-navy">{extracted.jobType} · {extracted.experienceLevel}</strong>
              </div>
            </div>
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase text-signal-slate mb-2">
              Kỹ năng trích xuất được ({extracted.requiredSkills.length})
            </h4>
            <div className="flex flex-wrap gap-2">
              {extracted.requiredSkills.length > 0 ? (
                extracted.requiredSkills.map((sk) => (
                  <SkillBadge key={sk} name={sk} size="sm" variant="default" />
                ))
              ) : (
                <span className="text-xs text-slate-400">Chưa phát hiện kỹ năng cụ thể.</span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <h4 className="text-xs font-semibold uppercase text-signal-slate mb-1.5">
                Mô tả công việc
              </h4>
              <p className="text-xs text-slate-700 bg-signal-offwhite p-4 rounded-2xl border border-slate-200/80 whitespace-pre-line leading-relaxed max-h-60 overflow-y-auto">
                {extracted.description}
              </p>
            </div>
            <div>
              <h4 className="text-xs font-semibold uppercase text-signal-slate mb-1.5">
                Yêu cầu ứng viên
              </h4>
              <p className="text-xs text-slate-700 bg-signal-offwhite p-4 rounded-2xl border border-slate-200/80 whitespace-pre-line leading-relaxed max-h-60 overflow-y-auto">
                {extracted.requirements}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
