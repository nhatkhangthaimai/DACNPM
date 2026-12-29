import React, { useEffect, useState } from 'react';
import { Calendar, Send, Sparkles } from 'lucide-react';
import { PageHeader } from '../../components/layout/PageHeader';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/SkillBadge';
import { useAuth } from '../../context/AuthContext';
import { useInvalidateQueries } from '../../hooks/useQueries';
import { apiService } from '../../services/api';
import { Application } from '../../types';

export const CandidateApplications: React.FC = () => {
  const { user } = useAuth();
  const { invalidateApplications, invalidateNotifications } = useInvalidateQueries();
  const [applications, setApplications] = useState<Application[]>([]);
  const [selectedApp, setSelectedApp] = useState<Application | null>(null);
  const [appToWithdraw, setAppToWithdraw] = useState<Application | null>(null);

  const loadApplications = () => {
    apiService.getApplications('candidate').then(setApplications);
  };

  useEffect(() => {
    loadApplications();
  }, [user?.id]);

  const confirmWithdraw = async () => {
    if (!appToWithdraw) return;
    await apiService.withdrawApplication(appToWithdraw.id);
    setAppToWithdraw(null);
    invalidateApplications();
    invalidateNotifications();
    loadApplications();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Lịch sử Đơn Ứng tuyển"
        subtitle="Theo dõi tiến độ xét duyệt đơn, điểm tương thích AI và phản hồi trực tiếp từ nhà tuyển dụng."
      />

      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
        {applications.length > 0 ? (
          <div className="divide-y divide-slate-100">
            {applications.map((app) => (
              <div
                key={app.id}
                className="p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-6 hover:bg-slate-50/50 transition-colors"
              >
                <div className="space-y-1.5 max-w-xl">
                  <div className="flex items-center gap-2.5">
                    <span className="text-xs font-semibold text-signal-slate uppercase tracking-wider">
                      {app.companyName}
                    </span>
                    <StatusBadge status={app.status} />
                  </div>
                  <h4 className="font-heading font-bold text-lg text-signal-navy">
                    {app.jobTitle}
                  </h4>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-signal-slate">
                    <span className="flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5" />
                      Ngày nộp: {new Date(app.createdAt).toLocaleDateString('vi-VN')}
                    </span>
                    {app.matchScore !== undefined && app.matchScore !== null && (
                      <span className="flex items-center gap-1 font-semibold text-signal-navy">
                        <Sparkles className="w-3.5 h-3.5 text-signal-lime-dark" />
                        AI Match: {Math.round(app.matchScore)}%
                      </span>
                    )}
                  </div>

                  {app.coverLetter && (
                    <p className="text-xs text-slate-500 italic line-clamp-1 pt-1">
                      Thư giới thiệu: &ldquo;{app.coverLetter}&rdquo;
                    </p>
                  )}

                  {app.interviewTime && (
                    <div className="mt-2 inline-flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                      <Calendar className="w-3.5 h-3.5 text-emerald-700" />
                      <span className="font-semibold">
                        Lịch phỏng vấn: {new Date(app.interviewTime).toLocaleString('vi-VN')}
                      </span>
                      {app.interviewLocation && (
                        <span className="text-emerald-700">· {app.interviewLocation}</span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-3 w-full md:w-auto justify-end">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setSelectedApp(app)}
                  >
                    Xem chi tiết
                  </Button>

                  {app.status !== 'withdrawn' && app.status !== 'offered' && app.status !== 'rejected' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setAppToWithdraw(app)}
                      className="text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                    >
                      Rút đơn
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="p-16 text-center">
            <Send className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <h4 className="font-heading font-bold text-lg text-signal-navy">
              Chưa có đơn ứng tuyển nào
            </h4>
            <p className="text-sm text-signal-slate mt-1 mb-4">
              Hãy khám phá các việc làm hấp dẫn và nộp đơn ngay để nhận kết quả phân tích AI.
            </p>
          </div>
        )}
      </div>

      {/* Detail Application Modal */}
      <Modal
        isOpen={!!selectedApp}
        onClose={() => setSelectedApp(null)}
        title="Chi tiết Đơn ứng tuyển"
        subtitle={`Vị trí: ${selectedApp?.jobTitle} · ${selectedApp?.companyName}`}
        maxWidth="md"
      >
        {selectedApp && (
          <div className="space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <span className="text-xs text-signal-slate">Trạng thái hiện tại:</span>
              <StatusBadge status={selectedApp.status} />
            </div>

            <div className="p-4 rounded-2xl bg-signal-offwhite border border-slate-200">
              <span className="text-xs font-semibold text-signal-slate uppercase tracking-wider block mb-1">
                Điểm tương thích AI:
              </span>
              <span className="font-heading font-bold text-2xl text-signal-navy">
                {selectedApp.matchScore !== undefined && selectedApp.matchScore !== null
                  ? `${Math.round(selectedApp.matchScore)}%`
                  : 'Chưa chấm điểm'}
              </span>
              {selectedApp.matchBreakdown && (
                <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                  {selectedApp.matchBreakdown.aiExplanation}
                </p>
              )}
            </div>

            {selectedApp.interviewTime && (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs space-y-1">
                <span className="font-bold text-emerald-900 block">
                  Lịch phỏng vấn đã hẹn:
                </span>
                <p className="text-emerald-800 font-semibold">
                  {new Date(selectedApp.interviewTime).toLocaleString('vi-VN')}
                </p>
                {selectedApp.interviewLocation && (
                  <p className="text-emerald-700">{selectedApp.interviewLocation}</p>
                )}
              </div>
            )}

            {selectedApp.internalNotes && (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs">
                <span className="font-bold text-amber-900 block mb-1">
                  Ghi chú từ Nhà tuyển dụng:
                </span>
                <p className="text-amber-800">{selectedApp.internalNotes}</p>
              </div>
            )}

            <div className="pt-4 border-t border-slate-100 flex justify-end">
              <Button variant="primary" onClick={() => setSelectedApp(null)}>
                Đóng
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Withdraw Confirmation Modal */}
      <Modal
        isOpen={!!appToWithdraw}
        onClose={() => setAppToWithdraw(null)}
        title="Xác nhận rút đơn ứng tuyển"
        maxWidth="sm"
      >
        {appToWithdraw && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              Bạn có chắc chắn muốn rút đơn ứng tuyển cho vị trí{' '}
              <strong className="text-signal-navy">{appToWithdraw.jobTitle}</strong>?
            </p>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button variant="outline" size="sm" onClick={() => setAppToWithdraw(null)}>
                Hủy bỏ
              </Button>
              <Button variant="danger" size="sm" onClick={confirmWithdraw}>
                Xác nhận rút đơn
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
