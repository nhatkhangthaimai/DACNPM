import React, { useEffect, useState } from 'react';
import { Activity, Database, Zap } from 'lucide-react';
import { PageHeader } from '../../components/layout/PageHeader';
import { StatCard } from '../../components/ui/StatCard';
import { apiService } from '../../services/api';
import { AdminStats, AuditLogItem } from '../../types';

export const SystemReports: React.FC = () => {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  useEffect(() => {
    Promise.all([
      apiService.getAdminStats(),
      apiService.getAuditLogs(25),
    ]).then(([statsData, logsData]) => {
      setStats(statsData);
      setAuditLogs(logsData);
    });
  }, []);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Báo cáo Hoạt động & Nhật ký Hệ thống (Audit Logs)"
        subtitle="Giám sát chỉ số trích xuất CV, kho vector pgvector và lịch sử thao tác kiểm toán từ cơ sở dữ liệu."
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
        <StatCard
          title="Tổng kết quả AI Match đã lưu"
          value={stats ? stats.totalMatches : '...'}
          subtitle="Gemini Hybrid Scoring + Cache DB"
          icon={Zap}
          variant="lime"
        />
        <StatCard
          title="Hồ sơ CV đã xử lý"
          value={stats ? stats.totalCvs : '...'}
          subtitle="pgvector 768-dim Embeddings"
          icon={Database}
          variant="navy"
        />
        <StatCard
          title="Tỷ lệ thành công trích xuất"
          value={stats ? `${stats.cvSuccessRate}%` : '...'}
          subtitle="Pydantic schema & content validated"
          icon={Activity}
          variant="white"
        />
      </div>

      {/* Audit Log Table */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-6 sm:p-8 space-y-4">
        <h3 className="font-heading font-bold text-xl text-signal-navy">
          Nhật ký Hoạt động Quản trị & AI (Audit Trail)
        </h3>

        {auditLogs.length > 0 ? (
          <div className="divide-y divide-slate-100">
            {auditLogs.map((log) => (
              <div
                key={log.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-signal-navy bg-signal-offwhite px-2 py-0.5 rounded-md border border-slate-200">
                      {log.action}
                    </span>
                    <span className="text-slate-600 font-medium">
                      {log.targetType ? `${log.targetType}:${log.targetId || ''}` : 'System'}
                    </span>
                  </div>
                  <span className="text-slate-400 block">
                    Thực hiện bởi: {log.userEmail} · IP: {log.ipAddress}
                  </span>
                </div>
                <span className="text-slate-400 sm:text-right shrink-0">
                  {new Date(log.createdAt).toLocaleString('vi-VN')}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-400 italic py-6 text-center">
            Chưa có bản ghi nhật ký kiểm toán nào (hoặc đang ở chế độ Demo offline).
          </p>
        )}
      </div>
    </div>
  );
};
