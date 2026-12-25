import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useApplications, useCandidateCVs, useJobs } from '../../hooks/useQueries';
import { JobCard } from '../../components/ui/JobCard';
import { Button } from '../../components/ui/Button';
import {
  Search,
  Upload,
  Briefcase,
  Sparkles,
  Send,
  ArrowRight,
  CheckCircle2,
  HelpCircle,
} from 'lucide-react';

/**
 * Simplified, jargon-free home screen specifically designed for general users (role = 'user')
 * who may not be familiar with technical "Dashboard" / "ATS" / "Analytics" terminology.
 */
export const UserHomePage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState('');

  const { data: jobs = [], isLoading: jobsLoading } = useJobs();
  const { data: cvs = [] } = useCandidateCVs(user?.id);
  const { data: applications = [] } = useApplications('candidate', user?.id);

  const publishedJobs = useMemo(
    () => jobs.filter((j) => j.status === 'published'),
    [jobs]
  );

  const filteredJobs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return publishedJobs.slice(0, 6);
    return publishedJobs
      .filter(
        (j) =>
          j.title.toLowerCase().includes(q) ||
          j.companyName.toLowerCase().includes(q) ||
          j.location.toLowerCase().includes(q) ||
          (j.requiredSkills || []).some((s) => s.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [publishedJobs, searchTerm]);

  const firstName = user?.fullName ? user.fullName.split('(')[0].trim() : 'bạn';

  const quickGuides = [
    {
      step: 'Bước 1',
      title: 'Tải CV của bạn lên',
      desc: 'Chọn file PDF, Word hoặc ảnh chụp CV. Hệ thống tự đọc thông tin giúp bạn.',
      actionLabel: cvs.length > 0 ? `Xem ${cvs.length} CV đã tải` : 'Tải CV ngay',
      path: '/user/cvs',
      icon: Upload,
      accent: 'bg-signal-lime text-signal-navy',
    },
    {
      step: 'Bước 2',
      title: 'Tìm việc làm phù hợp',
      desc: 'Xem danh sách công việc đang tuyển với mức lương và địa điểm rõ ràng.',
      actionLabel: `Xem ${publishedJobs.length} việc làm`,
      path: '/user/jobs',
      icon: Briefcase,
      accent: 'bg-signal-mint/25 text-teal-800',
    },
    {
      step: 'Bước 3',
      title: 'Kiểm tra độ hợp việc',
      desc: 'Xem bạn hợp với công việc bao nhiêu % và cần bổ sung kỹ năng gì.',
      actionLabel: 'Kiểm tra ngay',
      path: '/user/matching',
      icon: Sparkles,
      accent: 'bg-signal-lavender/25 text-[#5942be]',
    },
    {
      step: 'Bước 4',
      title: 'Theo dõi việc đã nộp',
      desc: 'Xem nhà tuyển dụng đã xem hồ sơ hay mời phỏng vấn chưa.',
      actionLabel: applications.length > 0 ? `${applications.length} đơn đã nộp` : 'Xem danh sách',
      path: '/user/applications',
      icon: Send,
      accent: 'bg-signal-gold/25 text-amber-800',
    },
  ];

  return (
    <div className="space-y-8">
      {/* Friendly Welcome + Instant Search Hero */}
      <section className="bg-signal-navy text-white rounded-3xl p-6 sm:p-8 shadow-md border border-signal-navy-border">
        <div className="max-w-3xl space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-signal-lime/15 text-signal-lime text-xs font-semibold">
            <HelpCircle className="w-3.5 h-3.5" />
            <span>Không gian đơn giản dành cho Người tìm việc</span>
          </div>

          <h1 className="font-heading text-2xl sm:text-3xl font-bold tracking-tight leading-snug">
            Xin chào {firstName}! Hôm nay bạn muốn tìm công việc gì?
          </h1>

          <p className="text-sm text-slate-300 leading-relaxed">
            Bạn không cần biết các thuật ngữ phức tạp. Chỉ cần gõ tên công việc bên dưới hoặc làm theo 4 bước hướng dẫn đơn giản ngay phía dưới.
          </p>

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <div className="relative flex-1">
              <Search className="w-5 h-5 text-slate-400 absolute left-4 top-3.5" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Ví dụ: Kế toán, Nhân viên kinh doanh, Lập trình, TP.HCM..."
                className="w-full pl-12 pr-4 py-3 rounded-2xl bg-white text-signal-navy text-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-signal-lime"
              />
            </div>
            <Button
              variant="lime"
              size="lg"
              onClick={() => navigate('/user/jobs')}
              icon={<ArrowRight className="w-4 h-4 text-signal-navy" />}
            >
              Tìm tất cả việc làm
            </Button>
          </div>
        </div>
      </section>

      {/* Simple Status Summary Strip */}
      <div className="bg-white rounded-2xl border border-slate-200/80 px-5 py-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3 text-sm text-signal-navy">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>
            Trạng thái của bạn: Đang có <strong>{cvs.length} CV</strong> trên hệ thống và{' '}
            <strong>{applications.length} việc</strong> đã nộp đơn.
          </span>
        </div>
        <button
          type="button"
          onClick={() => navigate('/user/profile')}
          className="text-xs font-semibold text-signal-navy hover:underline"
        >
          Cập nhật thông tin cá nhân →
        </button>
      </div>

      {/* 4 Easy Guided Steps (No Dashboard Jargon) */}
      <section className="space-y-4">
        <div>
          <h2 className="font-heading text-xl font-bold text-signal-navy">
            Hướng dẫn nhanh 4 bước
          </h2>
          <p className="text-sm text-signal-slate">
            Chọn việc bạn muốn làm ngay bên dưới:
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {quickGuides.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                onClick={() => navigate(item.path)}
                className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm hover:shadow-md hover:border-signal-navy/30 transition-all cursor-pointer flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-signal-slate">
                      {item.step}
                    </span>
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${item.accent}`}>
                      <Icon className="w-5 h-5" />
                    </div>
                  </div>
                  <h3 className="font-heading font-bold text-base text-signal-navy mb-1.5">
                    {item.title}
                  </h3>
                  <p className="text-xs text-signal-slate leading-relaxed mb-4">
                    {item.desc}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-signal-navy">
                  {item.actionLabel} <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Recommended Jobs Feed */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-heading text-xl font-bold text-signal-navy">
              {searchTerm.trim()
                ? `Kết quả tìm kiếm cho "${searchTerm.trim()}"`
                : 'Việc làm đang tuyển nổi bật'}
            </h2>
            <p className="text-sm text-signal-slate">
              Bấm vào từng công việc để xem chi tiết hoặc nộp đơn ngay.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate('/user/jobs')}>
            Xem tất cả ({publishedJobs.length})
          </Button>
        </div>

        {jobsLoading ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-signal-slate">
            Đang tải danh sách việc làm...
          </div>
        ) : filteredJobs.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {filteredJobs.map((job) => (
              <JobCard
                key={job.id}
                job={job}
                onViewDetails={() => navigate('/user/jobs')}
                onCheckMatch={() => navigate('/user/matching')}
                onApply={() => navigate('/user/jobs')}
              />
            ))}
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
            <p className="text-sm text-signal-slate">
              Không tìm thấy việc làm phù hợp với từ khóa "{searchTerm}".
            </p>
            <Button variant="soft" size="sm" onClick={() => setSearchTerm('')}>
              Xóa từ khóa tìm kiếm
            </Button>
          </div>
        )}
      </section>
    </div>
  );
};
