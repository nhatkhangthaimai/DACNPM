import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { apiService } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useJobs } from '../../hooks/useQueries';
import { Company, CompanyReview } from '../../types';
import { Button } from '../../components/ui/Button';
import { SkillBadge } from '../../components/ui/SkillBadge';
import {
  ArrowLeft,
  Building2,
  Globe,
  MapPin,
  Star,
  Users,
  Briefcase,
  CheckCircle2,
  MessageSquarePlus,
} from 'lucide-react';

export const CompanyDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const { data: allJobs = [] } = useJobs();

  const [company, setCompany] = useState<(Company & { avgRating: number; reviewCount: number }) | null>(null);
  const [reviews, setReviews] = useState<CompanyReview[]>([]);
  const [loading, setLoading] = useState(true);

  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState('');
  const [pros, setPros] = useState('');
  const [cons, setCons] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadData = async () => {
    if (!id) return;
    setLoading(true);
    try {
      const [compData, revData] = await Promise.all([
        apiService.getCompanyDetail(id),
        apiService.getCompanyReviews(id),
      ]);
      setCompany(compData);
      setReviews(revData);
    } catch {
      setCompany(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [id]);

  const companyJobs = useMemo(
    () => allJobs.filter((j) => j.companyId === id && j.status === 'published'),
    [allJobs, id]
  );

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    if (!isAuthenticated) {
      navigate('/login');
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiService.createCompanyReview(id, { rating, title, pros, cons });
      setTitle('');
      setPros('');
      setCons('');
      setFeedback('Cảm ơn bạn đã gửi đánh giá công ty!');
      await loadData();
    } catch (err: any) {
      setFeedback(err?.response?.data?.detail || 'Không thể gửi đánh giá lúc này.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-4 py-12 text-center text-sm text-signal-slate">
        Đang tải thông tin doanh nghiệp...
      </div>
    );
  }

  if (!company) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12 text-center space-y-4">
        <p className="text-base font-semibold text-signal-navy">Không tìm thấy thông tin doanh nghiệp.</p>
        <Button variant="outline" onClick={() => navigate('/user/home')}>
          Quay lại trang chủ
        </Button>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <button
        type="button"
        onClick={() => navigate(-1)}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-signal-slate hover:text-signal-navy"
      >
        <ArrowLeft className="w-4 h-4" />
        Quay lại
      </button>

      {/* Company Hero Card */}
      <div className="bg-signal-navy text-white rounded-3xl p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="flex items-start gap-4">
          <div className="w-16 h-16 rounded-2xl bg-signal-navy-light border border-signal-lime/40 text-signal-lime flex items-center justify-center shrink-0">
            <Building2 className="w-8 h-8" />
          </div>
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-heading text-2xl sm:text-3xl font-bold">{company.name}</h1>
              {company.verificationStatus === 'verified' && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-signal-lime text-signal-navy">
                  <CheckCircle2 className="w-3 h-3" /> Đã xác thực
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
              {company.industry && (
                <span className="inline-flex items-center gap-1">
                  <Briefcase className="w-3.5 h-3.5 text-signal-lime" /> {company.industry}
                </span>
              )}
              {company.companySize && (
                <span className="inline-flex items-center gap-1">
                  <Users className="w-3.5 h-3.5 text-signal-lime" /> {company.companySize} nhân viên
                </span>
              )}
              {company.address && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-signal-lime" /> {company.address}
                </span>
              )}
              {company.website && (
                <a
                  href={company.website}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-signal-lime hover:underline"
                >
                  <Globe className="w-3.5 h-3.5" /> Website
                </a>
              )}
            </div>
          </div>
        </div>

        {/* Rating Badge */}
        <div className="bg-signal-navy-light border border-signal-navy-border rounded-2xl px-5 py-4 text-center shrink-0">
          <div className="flex items-center justify-center gap-1.5 text-2xl font-heading font-bold text-signal-lime">
            <Star className="w-6 h-6 fill-signal-lime text-signal-lime" />
            <span>{company.avgRating > 0 ? company.avgRating.toFixed(1) : 'Mới'}</span>
          </div>
          <div className="text-[11px] text-slate-300 mt-0.5">
            {company.reviewCount} đánh giá · {companyJobs.length} việc đang tuyển
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Description + Open Jobs */}
        <div className="lg:col-span-7 space-y-6">
          <div className="bg-white rounded-3xl border border-slate-200 p-6 space-y-2">
            <h2 className="font-heading font-bold text-lg text-signal-navy">Giới thiệu doanh nghiệp</h2>
            <p className="text-sm text-slate-600 leading-relaxed whitespace-pre-line">
              {company.description || 'Doanh nghiệp đang tuyển dụng nhân sự đa ngành trên nền tảng HireSense AI.'}
            </p>
          </div>

          <div className="bg-white rounded-3xl border border-slate-200 p-6 space-y-4">
            <h2 className="font-heading font-bold text-lg text-signal-navy">
              Việc làm đang tuyển ({companyJobs.length})
            </h2>
            {companyJobs.length === 0 ? (
              <p className="text-xs text-signal-slate">Hiện chưa có vị trí nào đang mở.</p>
            ) : (
              <div className="space-y-3">
                {companyJobs.map((job) => (
                  <div
                    key={job.id}
                    className="p-4 rounded-2xl border border-slate-200 hover:border-signal-navy transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="font-heading font-bold text-sm text-signal-navy">{job.title}</div>
                      <div className="text-xs text-signal-slate">{job.location}</div>
                      <div className="flex flex-wrap gap-1 pt-1">
                        {(job.requiredSkills || []).slice(0, 4).map((sk) => (
                          <SkillBadge key={sk} name={sk} size="sm" variant="default" />
                        ))}
                      </div>
                    </div>
                    <Button variant="lime" size="sm" onClick={() => navigate('/user/home')}>
                      Xem & Ứng tuyển
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Reviews + Submit Review */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white rounded-3xl border border-slate-200 p-6 space-y-4">
            <h2 className="font-heading font-bold text-lg text-signal-navy flex items-center gap-2">
              <MessageSquarePlus className="w-5 h-5 text-signal-navy" />
              Đánh giá từ ứng viên & nhân viên
            </h2>

            <form onSubmit={handleSubmitReview} className="space-y-3 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-signal-slate">Chấm điểm:</span>
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    className="p-0.5"
                    aria-label={`${star} sao`}
                  >
                    <Star
                      className={`w-5 h-5 ${
                        star <= rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'
                      }`}
                    />
                  </button>
                ))}
              </div>

              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Tiêu đề ngắn (VD: Môi trường chuyên nghiệp, OT hợp lý)"
                className="w-full px-3.5 py-2 text-xs bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
              />
              <textarea
                rows={2}
                required
                value={pros}
                onChange={(e) => setPros(e.target.value)}
                placeholder="Điểm tích cực khi làm việc / phỏng vấn..."
                className="w-full px-3.5 py-2 text-xs bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
              />
              <textarea
                rows={2}
                value={cons}
                onChange={(e) => setCons(e.target.value)}
                placeholder="Điểm cần cải thiện (không bắt buộc)..."
                className="w-full px-3.5 py-2 text-xs bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
              />
              {feedback && <p className="text-xs font-medium text-emerald-700">{feedback}</p>}
              <Button type="submit" variant="primary" size="sm" isLoading={submitting} className="w-full">
                {isAuthenticated ? 'Gửi đánh giá' : 'Đăng nhập để gửi đánh giá'}
              </Button>
            </form>

            <div className="space-y-3 max-h-96 overflow-y-auto">
              {reviews.length === 0 ? (
                <p className="text-xs text-signal-slate text-center py-4">
                  Chưa có đánh giá nào. Hãy là người đầu tiên chia sẻ!
                </p>
              ) : (
                reviews.map((rev) => (
                  <div key={rev.id} className="p-3.5 rounded-2xl bg-signal-offwhite border border-slate-200/80 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-xs text-signal-navy">{rev.title}</span>
                      <span className="inline-flex items-center gap-0.5 text-xs font-bold text-amber-600">
                        <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" /> {rev.rating}/5
                      </span>
                    </div>
                    <p className="text-xs text-slate-700">
                      <strong className="text-emerald-700">Ưu điểm:</strong> {rev.pros}
                    </p>
                    {rev.cons && (
                      <p className="text-xs text-slate-600">
                        <strong className="text-amber-700">Góp ý:</strong> {rev.cons}
                      </p>
                    )}
                    <div className="text-[10px] text-slate-400">
                      {rev.reviewerName} · {new Date(rev.createdAt).toLocaleDateString('vi-VN')}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
