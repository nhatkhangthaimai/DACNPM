import React, { useEffect, useState } from 'react';
import { Building2, CheckCircle2, Globe, MapPin } from 'lucide-react';
import { PageHeader } from '../../components/layout/PageHeader';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/SkillBadge';
import { apiService } from '../../services/api';
import { Company } from '../../types';

export const AdminCompanies: React.FC = () => {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [selectedComp, setSelectedComp] = useState<Company | null>(null);
  const [taxIdInput, setTaxIdInput] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);

  const loadCompanies = () => {
    apiService.getAdminCompanies().then(setCompanies);
  };

  useEffect(() => {
    loadCompanies();
  }, []);

  const handleVerifyCompany = async (verificationStatus: string) => {
    if (!selectedComp) return;
    setIsVerifying(true);
    try {
      await apiService.verifyCompany(selectedComp.id, verificationStatus, taxIdInput.trim() || undefined);
      setSelectedComp(null);
      loadCompanies();
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'Không thể cập nhật trạng thái xác minh doanh nghiệp.');
    } finally {
      setIsVerifying(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Quản lý Doanh nghiệp Đối tác"
        subtitle="Danh sách các công ty và tập đoàn đăng ký sử dụng nền tảng HireSense AI."
      />

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {companies.map((comp) => (
          <div
            key={comp.id}
            className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm flex flex-col justify-between"
          >
            <div>
              <div className="flex items-start justify-between gap-4 mb-4">
                {comp.logoUrl ? (
                  <img
                    src={comp.logoUrl}
                    alt={comp.name}
                    className="w-14 h-14 rounded-2xl object-cover border border-slate-100"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-2xl bg-signal-offwhite border border-slate-200 flex items-center justify-center text-signal-navy">
                    <Building2 className="w-7 h-7" />
                  </div>
                )}
                <div className="flex flex-col items-end gap-1">
                  <StatusBadge status={comp.status} />
                  {comp.verificationStatus === 'verified' && (
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                      ✓ Đã xác minh MST
                    </span>
                  )}
                </div>
              </div>

              <h4 className="font-heading font-bold text-lg text-signal-navy mb-1">{comp.name}</h4>
              <span className="text-xs font-semibold text-signal-slate block mb-3">
                {comp.industry} · {comp.companySize}
              </span>

              <p className="text-xs text-slate-600 line-clamp-3 leading-relaxed mb-4">{comp.description}</p>

              <div className="space-y-1.5 text-xs text-signal-slate pt-3 border-t border-slate-100">
                <div className="flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate">{comp.address}</span>
                </div>
                {comp.website && (
                  <div className="flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <a
                      href={comp.website}
                      target="_blank"
                      rel="noreferrer"
                      className="text-signal-navy hover:underline truncate"
                    >
                      {comp.website}
                    </a>
                  </div>
                )}
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 mt-4 flex justify-end">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSelectedComp(comp);
                  setTaxIdInput(comp.taxId || '');
                }}
              >
                Chi tiết & Xác minh
              </Button>
            </div>
          </div>
        ))}
      </div>

      {/* Company Detail & Verification Modal */}
      <Modal
        isOpen={!!selectedComp}
        onClose={() => setSelectedComp(null)}
        title={selectedComp?.name || ''}
        subtitle={`${selectedComp?.industry} · ${selectedComp?.companySize}`}
        maxWidth="md"
      >
        {selectedComp && (
          <div className="space-y-4 text-sm">
            <p className="text-slate-600 leading-relaxed">{selectedComp.description}</p>
            <div className="p-3.5 rounded-2xl bg-signal-offwhite border border-slate-200 space-y-2 text-xs">
              <div>
                <strong>Địa chỉ:</strong> {selectedComp.address}
              </div>
              <div>
                <strong>Website:</strong> {selectedComp.website || 'Chưa cập nhật'}
              </div>
              <div>
                <strong>Trạng thái xác minh:</strong>{' '}
                <span className="font-bold uppercase">{selectedComp.verificationStatus || 'unverified'}</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-signal-slate mb-1">
                Mã số thuế doanh nghiệp (Tax ID)
              </label>
              <input
                type="text"
                value={taxIdInput}
                onChange={(e) => setTaxIdInput(e.target.value)}
                placeholder="Ví dụ: 0303490096"
                className="w-full bg-signal-offwhite text-sm rounded-xl px-4 py-2.5 border border-slate-200 focus:outline-none focus:border-signal-navy"
              />
            </div>

            <div className="pt-3 border-t border-slate-100 flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setSelectedComp(null)}>
                Đóng
              </Button>
              <Button
                variant="lime"
                size="sm"
                isLoading={isVerifying}
                icon={<CheckCircle2 className="w-4 h-4 text-signal-navy" />}
                onClick={() => handleVerifyCompany('verified')}
              >
                Xác minh Doanh nghiệp
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
