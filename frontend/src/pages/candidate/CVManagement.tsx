import React, { useState, useEffect } from 'react';
import { apiService } from '../../services/api';
import { CV, CVAIReview } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { useInvalidateQueries } from '../../hooks/useQueries';
import { PageHeader } from '../../components/layout/PageHeader';
import { FileUploadZone } from '../../components/ui/FileUploadZone';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { SkillBadge, StatusBadge } from '../../components/ui/SkillBadge';
import {
  FileText,
  Trash2,
  Star,
  Sparkles,
  GraduationCap,
  Briefcase,
  CheckCircle2,
  Edit3,
  Image as ImageIcon
} from 'lucide-react';

export const CVManagement: React.FC = () => {
  const { user } = useAuth();
  const { invalidateCVs } = useInvalidateQueries();
  const [cvs, setCvs] = useState<CV[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [selectedCVForReview, setSelectedCVForReview] = useState<CV | null>(null);
  const [cvToDelete, setCvToDelete] = useState<CV | null>(null);
  const [isEditingData, setIsEditingData] = useState(false);

  // Online CV Builder Modal
  const [showBuilder, setShowBuilder] = useState(false);
  const [bFullName, setBFullName] = useState(user?.fullName || '');
  const [bTitle, setBTitle] = useState('');
  const [bEmail, setBEmail] = useState(user?.email || '');
  const [bPhone, setBPhone] = useState('');
  const [bSummary, setBSummary] = useState('');
  const [bYears, setBYears] = useState('1');
  const [bSkills, setBSkills] = useState('');
  const [bExp, setBExp] = useState('');
  const [bEdu, setBEdu] = useState('');
  const [isSavingBuilder, setIsSavingBuilder] = useState(false);

  const handleSaveBuilder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bFullName.trim() || !bTitle.trim()) return;
    setIsSavingBuilder(true);
    try {
      const created = await apiService.createCvFromBuilder({
        fullName: bFullName.trim(),
        title: bTitle.trim(),
        email: bEmail.trim(),
        phone: bPhone.trim(),
        summary: bSummary.trim(),
        yearsOfExperience: Number(bYears) || 0,
        hardSkills: bSkills.split(',').map((s) => s.trim()).filter(Boolean),
        experienceText: bExp.trim(),
        educationText: bEdu.trim(),
      });
      setCvs((prev) => [created, ...prev.map((c) => ({ ...c, isPrimary: false }))]);
      if (user?.id) invalidateCVs(user.id);
      setShowBuilder(false);
    } finally {
      setIsSavingBuilder(false);
    }
  };
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  const [aiReviewResult, setAiReviewResult] = useState<CVAIReview | null>(null);
  const [aiReviewLoading, setAiReviewLoading] = useState(false);
  const [aiReviewModalOpen, setAiReviewModalOpen] = useState(false);
  const [aiReviewCvName, setAiReviewCvName] = useState('');
  const [editForm, setEditForm] = useState<{
    fullName: string;
    email: string;
    phone: string;
    summary: string;
    hardSkills: string;
    softSkills: string;
  }>({
    fullName: '',
    email: '',
    phone: '',
    summary: '',
    hardSkills: '',
    softSkills: '',
  });

  const isImageCV = (fileName: string) => {
    return /\.(jpe?g|png|webp|heic)$/i.test(fileName);
  };

  const openReviewModal = (cv: CV) => {
    setSelectedCVForReview(cv);
    setIsEditingData(false);
    setSaveSuccessMsg(null);
    if (cv.parsedData) {
      setEditForm({
        fullName: cv.parsedData.fullName || '',
        email: cv.parsedData.email || '',
        phone: cv.parsedData.phone || '',
        summary: cv.parsedData.summary || '',
        hardSkills: (cv.parsedData.hardSkills || []).join(', '),
        softSkills: (cv.parsedData.softSkills || []).join(', '),
      });
    } else {
      setEditForm({
        fullName: '',
        email: '',
        phone: '',
        summary: '',
        hardSkills: '',
        softSkills: '',
      });
    }
  };

  const handleSaveParsedData = async () => {
    if (!selectedCVForReview) return;
    setIsSavingEdit(true);
    setSaveSuccessMsg(null);
    try {
      const updated = await apiService.updateCVParsedData(
        selectedCVForReview.id,
        {
          full_name: editForm.fullName.trim(),
          email: editForm.email.trim(),
          phone: editForm.phone.trim(),
          summary: editForm.summary.trim(),
          hard_skills: editForm.hardSkills.split(',').map(s => s.trim()).filter(Boolean),
          soft_skills: editForm.softSkills.split(',').map(s => s.trim()).filter(Boolean),
        },
        user?.id
      );
      setCvs(prev => prev.map(c => c.id === updated.id ? updated : c));
      setSelectedCVForReview(updated);
      invalidateCVs(user?.id);
      setIsEditingData(false);
      setSaveSuccessMsg('Dữ liệu CV đã được cập nhật và xác thực thành công!');
      setTimeout(() => setSaveSuccessMsg(null), 4000);
    } catch (err: any) {
      alert(err?.response?.data?.detail?.message || 'Không thể cập nhật thông tin CV');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const [isDeleting, setIsDeleting] = useState(false);

  const loadCVs = () => {
    if (user?.id) {
      apiService.getCandidateCVs(user.id).then(setCvs);
    } else {
      setCvs([]);
    }
  };

  useEffect(() => {
    loadCVs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const handleUpload = async (file: File) => {
    if (!user?.id) return;
    setIsUploading(true);
    try {
      const newCv = await apiService.uploadAndAnalyzeCV(file, user.id);
      setCvs(prev => [newCv, ...prev.map(c => newCv.isPrimary ? { ...c, isPrimary: false } : c)]);
      invalidateCVs(user.id);
      openReviewModal(newCv);
    } finally {
      setIsUploading(false);
    }
  };

  const confirmDelete = async () => {
    if (!cvToDelete) return;
    setIsDeleting(true);
    const targetId = cvToDelete.id;
    setCvs(prev => prev.filter(c => c.id !== targetId));
    try {
      await apiService.deleteCV(targetId, user?.id);
      invalidateCVs(user?.id);
    } catch (err) {
      console.error('Lỗi khi xóa CV:', err);
    } finally {
      setIsDeleting(false);
      setCvToDelete(null);
      loadCVs();
    }
  };

  const handleOpenAIReview = async (cv: CV) => {
    setAiReviewCvName(cv.fileName);
    setAiReviewModalOpen(true);
    setAiReviewLoading(true);
    setAiReviewResult(null);
    try {
      const review = await apiService.reviewCVWithAI(cv.id);
      setAiReviewResult(review);
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'Không thể phân tích nhận xét CV lúc này.');
      setAiReviewModalOpen(false);
    } finally {
      setAiReviewLoading(false);
    }
  };

  const handleSetPrimary = async (id: string) => {
    setCvs(prev => prev.map(c => ({ ...c, isPrimary: c.id === id })));
    try {
      await apiService.setPrimaryCV(id, user?.id);
      invalidateCVs(user?.id);
    } catch (err) {
      console.error('Lỗi khi đặt CV chính:', err);
    }
    loadCVs();
  };


  return (
    <div className="space-y-8">
      <PageHeader
        title="Quản lý Hồ sơ & Phân tích CV bằng AI"
        subtitle="Hệ thống tự động đọc văn bản và sử dụng Gemini LLM để bóc tách thông tin có cấu trúc, phát hiện kỹ năng và phục vụ so khớp công việc."
        actions={
          <Button
            variant="lime"
            size="sm"
            icon={<Edit3 className="w-4 h-4 text-signal-navy" />}
            onClick={() => setShowBuilder(true)}
          >
            Tạo CV trực tuyến & Xuất PDF
          </Button>
        }
      />

      {/* Upload Zone */}
      <div className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200/80 shadow-sm">
        <h3 className="font-heading font-bold text-lg text-signal-navy mb-2 flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-signal-lime" />
          Tải lên CV mới để phân tích tự động
        </h3>
        <p className="text-xs text-signal-navy bg-signal-mint/15 border border-signal-mint/40 rounded-xl px-4 py-2.5 mb-4 flex items-center gap-2">
          <span className="text-base">✨</span>
          <span><strong>Hỗ trợ đa định dạng:</strong> Tải lên tệp <strong>PDF</strong>, <strong>DOCX</strong> hoặc <strong>Hình ảnh CV</strong> (JPG, PNG, WebP, ảnh iPhone HEIC) từ máy tính hoặc thư viện ảnh điện thoại. Công nghệ Gemini Multimodal Vision & OCR tự động phân tích và trích xuất.</span>
        </p>
        <FileUploadZone
          onFileUploaded={handleUpload}
          isUploading={isUploading}
        />
      </div>

      {/* List of Candidate CVs */}
      <div className="space-y-4">
        <h3 className="font-heading font-bold text-xl text-signal-navy">
          Danh sách CV đã tải lên ({cvs.length})
        </h3>

        <div className="grid grid-cols-1 gap-4">
          {cvs.map((cv) => (
            <div
              key={cv.id}
              className={`p-6 rounded-2xl border transition-all duration-200 bg-white ${cv.isPrimary
                ? 'border-signal-lime ring-1 ring-signal-lime shadow-sm'
                : 'border-slate-200 hover:border-slate-300'
                } flex flex-col md:flex-row items-start md:items-center justify-between gap-6`}
            >
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-2xl bg-signal-offwhite text-signal-navy border border-slate-200 flex items-center justify-center shrink-0">
                  {isImageCV(cv.fileName) ? (
                    <ImageIcon className="w-6 h-6 text-signal-teal" />
                  ) : (
                    <FileText className="w-6 h-6" />
                  )}
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <h4 className="font-heading font-bold text-base text-signal-navy">
                      {cv.fileName}
                    </h4>
                    {isImageCV(cv.fileName) && (
                      <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                        Ảnh CV (Vision)
                      </span>
                    )}
                    {cv.isPrimary && (
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-signal-lime text-signal-navy">
                        CV Chính
                      </span>
                    )}
                    <StatusBadge status={cv.extractionStatus} />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-signal-slate">
                    <span>Dung lượng: {(cv.fileSize / 1024).toFixed(1)} KB</span>
                    <span>Tải lên: {new Date(cv.createdAt).toLocaleDateString('vi-VN')}</span>
                    {(cv.extractionStatus === 'failed' || cv.extractionStatus === 'extraction_failed') ? (
                      <span className="text-rose-600 font-semibold block w-full mt-1">
                        ⚠️ Không thể đọc nội dung CV. Vui lòng tải lại ảnh rõ nét hơn hoặc bổ sung thông tin thủ công.
                      </span>
                    ) : (
                      cv.parsedData && (
                        <span className="text-signal-navy font-semibold">
                          Đã trích xuất {cv.parsedData.hardSkills.length} hard skills · {cv.parsedData.experience.length} công ty
                        </span>
                      )
                    )}
                  </div>
                </div>
              </div>

              {/* Actions */}
              <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto justify-end pt-4 md:pt-0 border-t md:border-t-0 border-slate-100">
                {cv.extractionStatus === 'completed' && (
                  <Button
                    variant="lime"
                    size="sm"
                    icon={<Sparkles className="w-3.5 h-3.5 text-signal-navy" />}
                    onClick={() => handleOpenAIReview(cv)}
                  >
                    Nhận xét CV (AI)
                  </Button>
                )}

                <Button
                  variant="outline"
                  size="sm"
                  icon={<Sparkles className="w-3.5 h-3.5 text-signal-navy" />}
                  onClick={() => openReviewModal(cv)}
                >
                  Xem dữ liệu AI
                </Button>

                {!cv.isPrimary && (
                  <Button
                    variant="soft"
                    size="sm"
                    icon={<Star className="w-3.5 h-3.5" />}
                    onClick={() => handleSetPrimary(cv.id)}
                  >
                    Đặt làm chính
                  </Button>
                )}

                <button
                  type="button"
                  onClick={() => setCvToDelete(cv)}
                  className="p-2.5 rounded-full text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                  title="Xóa CV"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Review Extracted Data Modal */}
      <Modal
        isOpen={!!selectedCVForReview}
        onClose={() => {
          setSelectedCVForReview(null);
          setIsEditingData(false);
          setSaveSuccessMsg(null);
        }}
        title="Dữ liệu Trích xuất bởi Gemini AI"
        subtitle={`Tệp: ${selectedCVForReview?.fileName} · Kiểm tra, chỉnh sửa và xác nhận thông tin`}
        maxWidth="2xl"
      >
        {selectedCVForReview && (
          <div className="space-y-6">
            {saveSuccessMsg && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-semibold rounded-2xl p-4 flex items-center gap-2.5 animate-fadeIn">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <span>{saveSuccessMsg}</span>
              </div>
            )}

            {/* If extraction failed and not editing */}
            {!isEditingData && (selectedCVForReview.extractionStatus === 'failed' || selectedCVForReview.extractionStatus === 'extraction_failed') && (
              <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 space-y-4">
                <div className="flex items-center gap-2.5 text-rose-800 font-bold text-base">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-pulse" />
                  <span>Trích xuất nội dung thất bại</span>
                </div>
                <p className="text-sm text-rose-700 leading-relaxed font-medium">
                  {isImageCV(selectedCVForReview.fileName)
                    ? 'Ảnh CV mờ, góc nghiêng hoặc không đọc được chữ. Bạn có thể tải lại ảnh rõ hơn hoặc tự bổ sung thông tin bên dưới.'
                    : 'Không thể đọc nội dung CV. Vui lòng tải lên file PDF/DOCX hợp lệ hoặc tự bổ sung thông tin bên dưới.'}
                </p>
                {selectedCVForReview.extractionError && (
                  <div className="text-xs text-rose-700 bg-white/80 p-3 rounded-xl border border-rose-200 font-mono">
                    <strong>Chi tiết lỗi:</strong> {selectedCVForReview.extractionError}
                  </div>
                )}
                <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs text-slate-500">Mã lỗi: CV_EXTRACTION_FAILED</span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      icon={<Edit3 className="w-3.5 h-3.5" />}
                      onClick={() => setIsEditingData(true)}
                    >
                      Tự bổ sung thông tin
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setSelectedCVForReview(null);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                    >
                      Tải lại tệp khác
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {/* EDIT MODE FORM */}
            {isEditingData ? (
              <div className="space-y-4 bg-slate-50/70 p-5 rounded-2xl border border-slate-200">
                <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                  <h4 className="font-heading font-bold text-base text-signal-navy flex items-center gap-2">
                    <Edit3 className="w-4 h-4 text-signal-navy" />
                    Chỉnh sửa thông tin ứng viên & Kỹ năng
                  </h4>
                  <span className="text-xs text-signal-slate">Dữ liệu sẽ được AI xác thực lại</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-signal-navy mb-1">
                      Họ và tên *
                    </label>
                    <input
                      type="text"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-signal-navy"
                      value={editForm.fullName}
                      onChange={e => setEditForm({ ...editForm, fullName: e.target.value })}
                      placeholder="Nguyễn Văn A"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-signal-navy mb-1">
                      Email liên hệ
                    </label>
                    <input
                      type="email"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-signal-navy"
                      value={editForm.email}
                      onChange={e => setEditForm({ ...editForm, email: e.target.value })}
                      placeholder="email@example.com"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-signal-navy mb-1">
                      Số điện thoại
                    </label>
                    <input
                      type="tel"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-signal-navy"
                      value={editForm.phone}
                      onChange={e => setEditForm({ ...editForm, phone: e.target.value })}
                      placeholder="0912345678"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-signal-navy mb-1">
                      Kỹ năng mềm (Soft Skills, cách nhau dấu phẩy)
                    </label>
                    <input
                      type="text"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-signal-navy"
                      value={editForm.softSkills}
                      onChange={e => setEditForm({ ...editForm, softSkills: e.target.value })}
                      placeholder="Giao tiếp, Làm việc nhóm, Quản lý thời gian"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-signal-navy mb-1">
                    Kỹ năng chuyên môn * (Hard Skills, cách nhau dấu phẩy)
                  </label>
                  <input
                    type="text"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-signal-navy"
                    value={editForm.hardSkills}
                    onChange={e => setEditForm({ ...editForm, hardSkills: e.target.value })}
                    placeholder="Python, FastAPI, ReactJS, PostgreSQL, Docker, Git"
                  />
                  <span className="text-[11px] text-signal-slate mt-1 block">
                    Kỹ năng chuyên môn đóng vai trò quyết định trong thuật toán so khớp Hybrid Matching.
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-signal-navy mb-1">
                    Tóm tắt năng lực / Giới thiệu bản thân
                  </label>
                  <textarea
                    rows={3}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-signal-navy"
                    value={editForm.summary}
                    onChange={e => setEditForm({ ...editForm, summary: e.target.value })}
                    placeholder="Mô tả kinh nghiệm, thế mạnh và định hướng nghề nghiệp..."
                  />
                </div>

                <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setIsEditingData(false)}
                    disabled={isSavingEdit}
                  >
                    Hủy bỏ
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    icon={<Sparkles className="w-3.5 h-3.5" />}
                    isLoading={isSavingEdit}
                    onClick={handleSaveParsedData}
                  >
                    Lưu & Xác thực lại AI
                  </Button>
                </div>
              </div>
            ) : (
              selectedCVForReview.parsedData && (
                <>
                  {/* Top toolbar with Edit button */}
                  <div className="flex items-center justify-between pb-1">
                    <span className="text-xs font-bold text-signal-navy">Thông tin trích xuất:</span>
                    <Button
                      variant="outline"
                      size="sm"
                      icon={<Edit3 className="w-3.5 h-3.5" />}
                      onClick={() => setIsEditingData(true)}
                    >
                      Chỉnh sửa thông tin
                    </Button>
                  </div>

                  {/* Header info */}
                  <div className="bg-signal-offwhite rounded-2xl p-5 border border-slate-200">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <h4 className="font-heading font-bold text-xl text-signal-navy">
                          {selectedCVForReview.parsedData.fullName || 'Chưa xác định tên'}
                        </h4>
                        <div className="flex flex-wrap items-center gap-4 text-xs text-signal-slate mt-1">
                          <span>Email: {selectedCVForReview.parsedData.email || 'N/A'}</span>
                          <span>Số điện thoại: {selectedCVForReview.parsedData.phone || 'N/A'}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          Schema Validated
                        </span>
                        {selectedCVForReview.contentValidated && (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 text-blue-800 border border-blue-200 text-xs font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />
                            Content Validated
                          </span>
                        )}
                      </div>
                    </div>

                    {selectedCVForReview.parsedData.summary && (
                      <p className="text-sm text-slate-600 mt-3 pt-3 border-t border-slate-200/80 leading-relaxed">
                        {selectedCVForReview.parsedData.summary}
                      </p>
                    )}
                  </div>

                  {/* Skills Matrix */}
                  <div>
                    <h4 className="font-heading font-bold text-sm text-signal-navy uppercase tracking-wider mb-3">
                      Kỹ năng chuyên môn trích xuất (Hard & Soft Skills)
                    </h4>
                    <div className="space-y-3">
                      <div>
                        <span className="text-xs font-semibold text-signal-slate block mb-1.5">
                          Hard Skills ({selectedCVForReview.parsedData.hardSkills.length}):
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {selectedCVForReview.parsedData.hardSkills.map((sk, i) => (
                            <SkillBadge key={i} name={sk} variant="default" />
                          ))}
                        </div>
                      </div>
                      <div>
                        <span className="text-xs font-semibold text-signal-slate block mb-1.5">
                          Soft Skills ({selectedCVForReview.parsedData.softSkills.length}):
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {selectedCVForReview.parsedData.softSkills.map((sk, i) => (
                            <SkillBadge key={i} name={sk} variant="lavender" />
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Experience records */}
                  <div>
                    <h4 className="font-heading font-bold text-sm text-signal-navy uppercase tracking-wider mb-3 flex items-center gap-2">
                      <Briefcase className="w-4 h-4 text-signal-navy" />
                      Lịch sử kinh nghiệm công tác ({selectedCVForReview.parsedData.experience.length})
                    </h4>
                    <div className="space-y-3">
                      {selectedCVForReview.parsedData.experience.map((exp, idx) => (
                        <div key={idx} className="p-4 rounded-xl bg-signal-offwhite border border-slate-200/80">
                          <div className="flex items-center justify-between font-bold text-sm text-signal-navy mb-1">
                            <span>{exp.jobTitle}</span>
                            <span className="text-xs font-medium text-signal-slate">
                              {exp.startDate} - {exp.endDate || (exp.isCurrent ? 'Hiện tại' : '')}
                            </span>
                          </div>
                          <span className="text-xs text-signal-slate block mb-2 font-medium">
                            {exp.companyName}
                          </span>
                          {exp.description && (
                            <p className="text-xs text-slate-600 leading-relaxed">{exp.description}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Education records */}
                  <div>
                    <h4 className="font-heading font-bold text-sm text-signal-navy uppercase tracking-wider mb-3 flex items-center gap-2">
                      <GraduationCap className="w-4 h-4 text-signal-navy" />
                      Học vấn & Bằng cấp
                    </h4>
                    <div className="space-y-2">
                      {selectedCVForReview.parsedData.education.map((edu, idx) => (
                        <div key={idx} className="p-4 rounded-xl bg-signal-offwhite border border-slate-200/80 flex items-center justify-between">
                          <div>
                            <span className="font-bold text-sm text-signal-navy block">
                              {edu.institution}
                            </span>
                            <span className="text-xs text-signal-slate">
                              {edu.degree} · Chuyên ngành: {edu.fieldOfStudy}
                            </span>
                          </div>
                          {edu.gpa && (
                            <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-signal-mint/20 text-[#1b7a66]">
                              GPA: {edu.gpa}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="pt-6 border-t border-slate-100 flex items-center justify-end">
                    <Button
                      variant="primary"
                      onClick={() => {
                        setSelectedCVForReview(null);
                        setIsEditingData(false);
                      }}
                    >
                      Xác nhận & Đóng
                    </Button>
                  </div>
                </>
              )
            )}
          </div>
        )}
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={!!cvToDelete}
        onClose={() => setCvToDelete(null)}
        title="Xác nhận xóa tệp CV"
        maxWidth="md"
      >
        {cvToDelete && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              Bạn có chắc chắn muốn xóa tệp CV <strong className="text-signal-navy font-bold">{cvToDelete.fileName}</strong> khỏi hệ thống?
            </p>
            <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">
              ⚠️ <strong>Lưu ý:</strong> Hành động này sẽ xóa vĩnh viễn tệp CV và các kết quả so khớp AI liên quan khỏi cơ sở dữ liệu.
            </div>
            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCvToDelete(null)}
                disabled={isDeleting}
              >
                Hủy bỏ
              </Button>
              <Button
                variant="primary"
                size="sm"
                className="bg-rose-600 hover:bg-rose-700 text-white border-transparent"
                icon={<Trash2 className="w-4 h-4" />}
                isLoading={isDeleting}
                onClick={confirmDelete}
              >
                Xác nhận Xóa
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* AI CV Review & ATS Coach Modal */}
      <Modal
        isOpen={aiReviewModalOpen}
        onClose={() => setAiReviewModalOpen(false)}
        title="AI Nhận xét & Tối ưu CV chuẩn ATS"
        subtitle={`Hồ sơ: ${aiReviewCvName}`}
        maxWidth="2xl"
      >
        {aiReviewLoading ? (
          <div className="py-12 text-center text-sm text-signal-slate">
            Gemini AI đang đánh giá bố cục, từ khóa ATS và viết lại phần Tóm tắt giúp bạn...
          </div>
        ) : aiReviewResult ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-signal-navy text-white">
              <div>
                <span className="text-xs text-slate-300 block">Điểm chuẩn ATS ước tính</span>
                <span className="font-heading text-3xl font-bold text-signal-lime">
                  {aiReviewResult.atsScore}/100
                </span>
              </div>
              <span className="text-[11px] font-mono px-2.5 py-1 rounded-full bg-signal-navy-light border border-signal-navy-border text-slate-300">
                {aiReviewResult.modelVersion}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-2xl bg-signal-mint/10 border border-signal-mint/30 space-y-2">
                <h4 className="font-heading font-bold text-sm text-teal-900">Điểm mạnh nổi bật</h4>
                <ul className="space-y-1.5 text-xs text-teal-800 list-disc pl-4">
                  {aiReviewResult.strengths.map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ul>
              </div>
              <div className="p-4 rounded-2xl bg-signal-coral/10 border border-signal-coral/30 space-y-2">
                <h4 className="font-heading font-bold text-sm text-rose-900">Điểm cần cải thiện</h4>
                <ul className="space-y-1.5 text-xs text-rose-800 list-disc pl-4">
                  {aiReviewResult.weaknesses.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-signal-offwhite border border-slate-200 space-y-2">
              <h4 className="font-heading font-bold text-sm text-signal-navy">
                Gợi ý viết lại phần Tóm tắt (Summary)
              </h4>
              <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line">
                {aiReviewResult.suggestedSummary}
              </p>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Online CV Builder & PDF Print Modal */}
      <Modal
        isOpen={showBuilder}
        onClose={() => !isSavingBuilder && setShowBuilder(false)}
        title="Trình tạo CV trực tuyến chuẩn ATS"
        subtitle="Điền thông tin để lưu thành CV chính thức trên hệ thống và xuất PDF bằng trình duyệt."
        maxWidth="2xl"
      >
        <form onSubmit={handleSaveBuilder} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              value={bFullName}
              onChange={(e) => setBFullName(e.target.value)}
              placeholder="Họ và tên *"
              className="px-3.5 py-2 text-xs bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
            />
            <input
              type="text"
              required
              value={bTitle}
              onChange={(e) => setBTitle(e.target.value)}
              placeholder="Chức danh mục tiêu (VD: Kế toán tổng hợp) *"
              className="px-3.5 py-2 text-xs bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
            />
            <input
              type="email"
              value={bEmail}
              onChange={(e) => setBEmail(e.target.value)}
              placeholder="Email liên hệ"
              className="px-3.5 py-2 text-xs bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
            />
            <input
              type="text"
              value={bPhone}
              onChange={(e) => setBPhone(e.target.value)}
              placeholder="Số điện thoại"
              className="px-3.5 py-2 text-xs bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="number"
              min="0"
              step="0.5"
              value={bYears}
              onChange={(e) => setBYears(e.target.value)}
              placeholder="Số năm kinh nghiệm"
              className="px-3.5 py-2 text-xs bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
            />
            <input
              type="text"
              value={bSkills}
              onChange={(e) => setBSkills(e.target.value)}
              placeholder="Kỹ năng (cách nhau dấu phẩy: Excel, MISA, Thuế...)"
              className="sm:col-span-2 px-3.5 py-2 text-xs bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
            />
          </div>
          <textarea
            rows={2}
            value={bSummary}
            onChange={(e) => setBSummary(e.target.value)}
            placeholder="Tóm tắt mục tiêu nghề nghiệp..."
            className="w-full px-3.5 py-2 text-xs bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
          />
          <textarea
            rows={3}
            value={bExp}
            onChange={(e) => setBExp(e.target.value)}
            placeholder="Kinh nghiệm làm việc / Dự án nổi bật..."
            className="w-full px-3.5 py-2 text-xs bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
          />
          <input
            type="text"
            value={bEdu}
            onChange={(e) => setBEdu(e.target.value)}
            placeholder="Học vấn / Trường Đại học - Cao đẳng"
            className="w-full px-3.5 py-2 text-xs bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
          />
          <div className="flex flex-wrap justify-between gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => window.print()}>
              In / Lưu PDF
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowBuilder(false)}>
                Đóng
              </Button>
              <Button type="submit" variant="lime" size="sm" isLoading={isSavingBuilder}>
                Lưu CV vào hệ thống
              </Button>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
};
