import React, { useState, useEffect } from 'react';
import { apiService } from '../../services/api';
import { Application, CV, InterviewGuide, Job } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { PageHeader } from '../../components/layout/PageHeader';
import { MatchScoreRing } from '../../components/ui/MatchScoreRing';
import { StatusBadge } from '../../components/ui/SkillBadge';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { SkillGapPanel } from '../../components/ui/SkillGapPanel';
import { Sparkles, Users, FileText, ExternalLink, Mail, Phone, MapPin, Briefcase, GraduationCap, Award, Globe, Calendar, MessageSquare, Search } from 'lucide-react';

export const CandidateRanking: React.FC = () => {
  const { user } = useAuth();
  const [applications, setApplications] = useState<Application[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedJobFilter, setSelectedJobFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'score'>('newest');
  const [selectedAppForReport, setSelectedAppForReport] = useState<Application | null>(null);
  const [internalNotesEdit, setInternalNotesEdit] = useState('');

  // CV Viewer Modal state
  const [selectedAppForCV, setSelectedAppForCV] = useState<Application | null>(null);
  const [viewingCV, setViewingCV] = useState<CV | null>(null);
  const [isLoadingCV, setIsLoadingCV] = useState(false);
  const [cvError, setCvError] = useState<string | null>(null);
  const [interviewGuideApp, setInterviewGuideApp] = useState<Application | null>(null);
  const [interviewGuide, setInterviewGuide] = useState<InterviewGuide | null>(null);
  const [isLoadingGuide, setIsLoadingGuide] = useState(false);

  // Interview Schedule Modal state
  const [scheduleModalApp, setScheduleModalApp] = useState<Application | null>(null);
  const [interviewDateTime, setInterviewDateTime] = useState('');
  const [interviewMode, setInterviewMode] = useState<'online' | 'offline'>('online');
  const [interviewLocation, setInterviewLocation] = useState('');
  const [interviewNote, setInterviewNote] = useState('');
  const [isScheduling, setIsScheduling] = useState(false);

  // Direct Chat Modal + Talent Pool Search Modal
  const [chatApp, setChatApp] = useState<Application | null>(null);
  const [chatMessages, setChatMessages] = useState<Array<{ id: string; senderName: string; senderRole: string; content: string; createdAt: string }>>([]);
  const [chatInput, setChatInput] = useState('');
  const [isSendingChat, setIsSendingChat] = useState(false);

  const [showTalentPool, setShowTalentPool] = useState(false);
  const [talentQuery, setTalentQuery] = useState('');
  const [talentResults, setTalentResults] = useState<Array<{ cvId: string; candidateName: string; title: string; location: string; yearsOfExperience: number; hardSkills: string[]; summary: string }>>([]);
  const [isSearchingTalent, setIsSearchingTalent] = useState(false);

  const handleOpenChat = async (app: Application) => {
    setChatApp(app);
    setChatInput('');
    const msgs = await apiService.getApplicationMessages(app.id).catch(() => []);
    setChatMessages(msgs);
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatApp || !chatInput.trim()) return;
    setIsSendingChat(true);
    try {
      const sent = await apiService.sendApplicationMessage(chatApp.id, chatInput.trim());
      setChatMessages((prev) => [...prev, sent]);
      setChatInput('');
    } finally {
      setIsSendingChat(false);
    }
  };

  const handleSearchTalentPool = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setIsSearchingTalent(true);
    try {
      const res = await apiService.searchTalentPool(talentQuery.trim() || undefined);
      setTalentResults(res);
    } finally {
      setIsSearchingTalent(false);
    }
  };

  const handleSubmitSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleModalApp || !interviewDateTime || !interviewLocation.trim()) return;
    setIsScheduling(true);
    try {
      const updated = await apiService.scheduleInterview(scheduleModalApp.id, {
        scheduledAt: new Date(interviewDateTime).toISOString(),
        mode: interviewMode,
        locationOrLink: interviewLocation.trim(),
        note: interviewNote.trim(),
      });
      setApplications((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setScheduleModalApp(null);
      setInterviewDateTime('');
      setInterviewLocation('');
      setInterviewNote('');
    } catch {
      alert('Không thể đặt lịch phỏng vấn lúc này. Vui lòng thử lại.');
    } finally {
      setIsScheduling(false);
    }
  };

  const handleOpenInterviewGuide = async (app: Application) => {
    setInterviewGuideApp(app);
    setInterviewGuide(null);
    setIsLoadingGuide(true);
    try {
      const res = await apiService.generateInterviewGuide(app.id);
      setInterviewGuide(res);
    } catch {
      setInterviewGuide(null);
    } finally {
      setIsLoadingGuide(false);
    }
  };

  const handleOpenCV = async (app: Application) => {
    setSelectedAppForCV(app);
    setViewingCV(null);
    setCvError(null);
    if (!app.cvId) {
      setCvError('Không tìm thấy mã CV gắn với đơn ứng tuyển này.');
      return;
    }
    setIsLoadingCV(true);
    try {
      const cvData = await apiService.getCVById(app.cvId);
      setViewingCV(cvData);
    } catch (err: any) {
      setCvError(err?.response?.data?.detail || 'Không thể tải thông tin CV từ máy chủ.');
    } finally {
      setIsLoadingCV(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [user?.id]);

  const loadData = () => {
    Promise.all([
      apiService.getApplications('recruiter'),
      apiService.getJobs(),
    ]).then(([appsData, jobsData]) => {
      setApplications(appsData);
      setJobs(jobsData);
    });
  };

  const handleUpdateStatus = async (appId: string, status: Application['status']) => {
    await apiService.updateApplicationStatus(appId, status);
    loadData();
  };

  const handleSaveNotes = async () => {
    if (!selectedAppForReport) return;
    await apiService.updateApplicationStatus(selectedAppForReport.id, selectedAppForReport.status, internalNotesEdit);
    setSelectedAppForReport(prev => prev ? { ...prev, internalNotes: internalNotesEdit } : null);
    loadData();
  };

  const filteredApps = applications
    .filter(a => selectedJobFilter === 'all' || a.jobId === selectedJobFilter)
    .sort((a, b) => {
      if (sortBy === 'score') {
        return (b.matchScore || 0) - (a.matchScore || 0);
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bảng Xếp hạng Ứng viên Thông minh (AI Candidate Ranking)"
        subtitle="Hệ thống tự động chấm điểm và xếp hạng ứng viên dựa trên độ khớp kỹ năng thực tế và mô hình ngữ nghĩa Gemini."
        badge="Live AI Scoring"
        actions={
          <Button
            variant="primary"
            size="sm"
            icon={<Search className="w-4 h-4 text-signal-lime" />}
            onClick={() => {
              setShowTalentPool(true);
              handleSearchTalentPool();
            }}
          >
            Tìm ứng viên (Talent Pool)
          </Button>
        }
      />

      {/* Filter by Job & Sort */}
      <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200/80 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase text-signal-slate">Lọc theo JD:</span>
            <select
              value={selectedJobFilter}
              onChange={(e) => setSelectedJobFilter(e.target.value)}
              className="bg-signal-offwhite text-sm font-semibold rounded-xl px-4 py-2 border border-slate-200 focus:outline-none focus:border-signal-navy"
            >
              <option value="all">Tất cả vị trí tuyển dụng</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase text-signal-slate">Sắp xếp:</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'newest' | 'score')}
              className="bg-signal-offwhite text-sm font-semibold rounded-xl px-4 py-2 border border-slate-200 focus:outline-none focus:border-signal-navy cursor-pointer"
            >
              <option value="newest">Mới nộp nhất</option>
              <option value="score">Điểm AI cao nhất</option>
            </select>
          </div>
        </div>

        <span className="text-xs text-signal-slate font-medium">
          Tìm thấy {filteredApps.length} ứng viên đã nộp đơn
        </span>
      </div>

      {/* Candidate Ranking List */}
      <div className="space-y-4">
        {filteredApps.length > 0 ? filteredApps.map((app, index) => (
          <div
            key={app.id}
            className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm hover:shadow-md transition-all flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6"
          >
            <div className="flex items-start gap-5">
              {/* Rank Position Chip & Score Ring */}
              <div className="flex items-center gap-3 shrink-0">
                <div className="w-8 h-8 rounded-full bg-signal-navy text-white flex items-center justify-center font-heading font-bold text-sm">
                  #{index + 1}
                </div>
                <MatchScoreRing score={app.matchScore ?? 0} size={76} strokeWidth={6} />
              </div>

              <div>
                <div className="flex items-center gap-2.5 mb-1">
                  <h4 className="font-heading font-bold text-lg text-signal-navy">
                    {app.candidateName}
                  </h4>
                  <StatusBadge status={app.status} />
                </div>
                <span className="text-xs text-signal-slate block mb-2">
                  Ứng tuyển: <strong className="text-signal-navy">{app.jobTitle}</strong> · Email: {app.candidateEmail} · Ngày nộp: {new Date(app.createdAt).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                </span>

                {app.matchBreakdown && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-emerald-700 font-semibold mr-1">
                      Kỹ năng khớp: {(app.matchBreakdown.matchedSkills || []).slice(0, 4).join(', ')}
                    </span>
                    {(app.matchBreakdown.missingRequiredSkills || []).length > 0 && (
                      <span className="text-rose-600 font-semibold">
                        · Thiếu: {(app.matchBreakdown.missingRequiredSkills || []).join(', ')}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Status change and actions */}
            <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto justify-end pt-4 lg:pt-0 border-t lg:border-t-0 border-slate-100">
              <Button
                variant="outline"
                size="sm"
                icon={<FileText className="w-3.5 h-3.5 text-signal-navy" />}
                onClick={() => handleOpenCV(app)}
              >
                Xem CV
              </Button>

              <Button
                variant="outline"
                size="sm"
                icon={<Sparkles className="w-3.5 h-3.5 text-signal-navy" />}
                onClick={() => {
                  setSelectedAppForReport(app);
                  setInternalNotesEdit(app.internalNotes || '');
                }}
              >
                Báo cáo AI & Ghi chú
              </Button>

              <Button
                variant="lime"
                size="sm"
                icon={<Sparkles className="w-3.5 h-3.5 text-signal-navy" />}
                onClick={() => handleOpenInterviewGuide(app)}
              >
                Câu hỏi phỏng vấn AI
              </Button>

              <Button
                variant="outline"
                size="sm"
                icon={<Calendar className="w-3.5 h-3.5 text-signal-navy" />}
                onClick={() => {
                  setScheduleModalApp(app);
                  setInterviewNote(app.internalNotes || '');
                }}
              >
                {app.interviewTime ? 'Đổi lịch PV' : 'Đặt lịch PV'}
              </Button>

              <Button
                variant="outline"
                size="sm"
                icon={<MessageSquare className="w-3.5 h-3.5 text-signal-navy" />}
                onClick={() => handleOpenChat(app)}
              >
                Nhắn tin
              </Button>

              <select
                value={app.status}
                onChange={(e) => handleUpdateStatus(app.id, e.target.value as any)}
                className="bg-signal-offwhite text-xs font-semibold rounded-xl px-3 py-2 border border-slate-200 focus:outline-none focus:border-signal-navy"
              >
                <option value="submitted">Mới nộp</option>
                <option value="reviewing">Đang duyệt hồ sơ</option>
                <option value="shortlisted">Lọt phỏng vấn</option>
                <option value="interviewed">Đã phỏng vấn</option>
                <option value="offered">Mời nhận việc (Offer)</option>
                <option value="rejected">Từ chối hồ sơ</option>
              </select>
            </div>
          </div>
        )) : (
          <div className="bg-white rounded-3xl p-12 border border-slate-200/80 text-center space-y-2">
            <Users className="w-10 h-10 text-slate-300 mx-auto" />
            <h4 className="font-heading font-bold text-base text-signal-navy">Chưa có ứng viên nào cho tiêu chí này</h4>
            <p className="text-xs text-signal-slate">Các hồ sơ ứng tuyển mới sẽ tự động được chấm điểm và xếp hạng tại đây.</p>
          </div>
        )}
      </div>

      {/* Candidate CV Viewer Modal */}
      <Modal
        isOpen={!!selectedAppForCV}
        onClose={() => {
          setSelectedAppForCV(null);
          setViewingCV(null);
          setCvError(null);
        }}
        title={`Hồ sơ CV: ${selectedAppForCV?.candidateName || ''}`}
        subtitle={`Ứng tuyển vị trí: ${selectedAppForCV?.jobTitle || ''}`}
        maxWidth="2xl"
      >
        {isLoadingCV ? (
          <div className="py-12 text-center text-sm text-signal-slate">
            Đang tải nội dung CV từ hệ thống...
          </div>
        ) : cvError ? (
          <div className="p-6 bg-rose-50 border border-rose-200 rounded-2xl text-center text-sm text-rose-700">
            {cvError}
          </div>
        ) : viewingCV ? (
          <div className="space-y-5 max-h-[75vh] overflow-y-auto pr-1">
            {/* File header & download/open action */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-signal-offwhite border border-slate-200">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-signal-navy text-signal-lime flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-signal-navy truncate">
                    {viewingCV.fileName}
                  </div>
                  <div className="text-xs text-signal-slate">
                    {(viewingCV.fileSize / 1024).toFixed(1)} KB · Trạng thái trích xuất:{' '}
                    <span className="font-semibold text-emerald-700">
                      {viewingCV.extractionStatus === 'completed' ? 'Hoàn tất' : viewingCV.extractionStatus}
                    </span>
                  </div>
                </div>
              </div>
              {viewingCV.fileUrl && (
                <a
                  href={viewingCV.fileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-signal-navy text-signal-lime text-xs font-bold hover:opacity-90 transition-opacity shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Mở / Tải file gốc
                </a>
              )}
            </div>

            {viewingCV.parsedData ? (
              <div className="space-y-5">
                {/* Contact info */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-700 bg-white p-4 rounded-2xl border border-slate-200/80">
                  <div className="flex items-center gap-2">
                    <Mail className="w-4 h-4 text-slate-400 shrink-0" />
                    <span className="truncate">{viewingCV.parsedData.email || selectedAppForCV?.candidateEmail || 'Chưa cập nhật'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Phone className="w-4 h-4 text-slate-400 shrink-0" />
                    <span>{viewingCV.parsedData.phone || 'Chưa cập nhật'}</span>
                  </div>
                  {viewingCV.parsedData.address && (
                    <div className="flex items-center gap-2 sm:col-span-2">
                      <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>{viewingCV.parsedData.address}</span>
                    </div>
                  )}
                </div>

                {/* Summary */}
                {viewingCV.parsedData.summary && (
                  <div>
                    <h5 className="text-xs font-bold uppercase text-signal-navy tracking-wider mb-1.5">
                      Giới thiệu bản thân
                    </h5>
                    <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
                      {viewingCV.parsedData.summary}
                    </p>
                  </div>
                )}

                {/* Hard Skills */}
                {viewingCV.parsedData.hardSkills && viewingCV.parsedData.hardSkills.length > 0 && (
                  <div>
                    <h5 className="text-xs font-bold uppercase text-signal-navy tracking-wider mb-2">
                      Kỹ năng chuyên môn ({viewingCV.parsedData.hardSkills.length})
                    </h5>
                    <div className="flex flex-wrap gap-1.5">
                      {viewingCV.parsedData.hardSkills.map((sk, idx) => (
                        <span key={idx} className="text-xs px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                          {sk}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Soft Skills */}
                {viewingCV.parsedData.softSkills && viewingCV.parsedData.softSkills.length > 0 && (
                  <div>
                    <h5 className="text-xs font-bold uppercase text-signal-navy tracking-wider mb-2">
                      Kỹ năng mềm ({viewingCV.parsedData.softSkills.length})
                    </h5>
                    <div className="flex flex-wrap gap-1.5">
                      {viewingCV.parsedData.softSkills.map((sk, idx) => (
                        <span key={idx} className="text-xs px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 font-medium">
                          {sk}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Experience */}
                {viewingCV.parsedData.experience && viewingCV.parsedData.experience.length > 0 && (
                  <div>
                    <h5 className="text-xs font-bold uppercase text-signal-navy tracking-wider mb-2 flex items-center gap-1.5">
                      <Briefcase className="w-3.5 h-3.5" /> Kinh nghiệm làm việc
                    </h5>
                    <div className="space-y-2.5">
                      {viewingCV.parsedData.experience.map((exp: any, idx: number) => (
                        <div key={idx} className="p-3.5 rounded-xl bg-white border border-slate-200/80 text-xs">
                          <div className="font-bold text-signal-navy">
                            {exp.job_title || exp.jobTitle || 'Vị trí'} — {exp.company_name || exp.companyName || ''}
                          </div>
                          {(exp.start_date || exp.startDate || exp.end_date || exp.endDate) && (
                            <div className="text-slate-500 text-[11px] mt-0.5">
                              {exp.start_date || exp.startDate || ''} - {exp.end_date || exp.endDate || 'Hiện tại'}
                            </div>
                          )}
                          {exp.description && (
                            <p className="text-slate-600 mt-1.5 leading-relaxed whitespace-pre-line">
                              {exp.description}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Education */}
                {viewingCV.parsedData.education && viewingCV.parsedData.education.length > 0 && (
                  <div>
                    <h5 className="text-xs font-bold uppercase text-signal-navy tracking-wider mb-2 flex items-center gap-1.5">
                      <GraduationCap className="w-3.5 h-3.5" /> Học vấn
                    </h5>
                    <div className="space-y-2">
                      {viewingCV.parsedData.education.map((edu: any, idx: number) => (
                        <div key={idx} className="p-3.5 rounded-xl bg-white border border-slate-200/80 text-xs">
                          <div className="font-bold text-signal-navy">
                            {edu.institution || 'Trường học'}
                          </div>
                          <div className="text-slate-600 mt-0.5">
                            {[edu.degree, edu.field_of_study || edu.fieldOfStudy].filter(Boolean).join(' · ')}
                            {edu.gpa ? ` · GPA: ${edu.gpa}` : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Certifications */}
                {viewingCV.parsedData.certifications && viewingCV.parsedData.certifications.length > 0 && (
                  <div>
                    <h5 className="text-xs font-bold uppercase text-signal-navy tracking-wider mb-1.5 flex items-center gap-1.5">
                      <Award className="w-3.5 h-3.5" /> Chứng chỉ
                    </h5>
                    <ul className="list-disc pl-5 text-xs text-slate-700 space-y-1">
                      {viewingCV.parsedData.certifications.map((cert: string, idx: number) => (
                        <li key={idx}>{cert}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Languages */}
                {viewingCV.parsedData.languages && viewingCV.parsedData.languages.length > 0 && (
                  <div>
                    <h5 className="text-xs font-bold uppercase text-signal-navy tracking-wider mb-1.5 flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5" /> Ngoại ngữ
                    </h5>
                    <div className="flex flex-wrap gap-1.5">
                      {viewingCV.parsedData.languages.map((lang: string, idx: number) => (
                        <span key={idx} className="text-xs px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-blue-800 font-medium">
                          {lang}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-6 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900">
                CV này chưa có dữ liệu trích xuất có cấu trúc. Bạn có thể bấm nút <strong>Mở / Tải file gốc</strong> ở trên để xem trực tiếp.
              </div>
            )}

            {/* Cover letter if present */}
            {selectedAppForCV?.coverLetter && (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                <h5 className="text-xs font-bold uppercase text-signal-navy tracking-wider mb-1.5">
                  Thư giới thiệu (Cover Letter)
                </h5>
                <p className="text-xs text-slate-700 italic whitespace-pre-line">
                  {selectedAppForCV.coverLetter}
                </p>
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 flex justify-end">
              <Button variant="primary" size="sm" onClick={() => setSelectedAppForCV(null)}>
                Đóng
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* AI Report & Recruiter Review Modal */}
      <Modal
        isOpen={!!selectedAppForReport}
        onClose={() => setSelectedAppForReport(null)}
        title={`Đánh giá Ứng viên: ${selectedAppForReport?.candidateName}`}
        subtitle={`Vị trí: ${selectedAppForReport?.jobTitle}`}
        maxWidth="2xl"
      >
        {selectedAppForReport && (
          <div className="space-y-6">
            {selectedAppForReport.matchBreakdown ? (
              <SkillGapPanel
                breakdown={selectedAppForReport.matchBreakdown}
                jobTitle={selectedAppForReport.jobTitle}
                candidateName={selectedAppForReport.candidateName}
              />
            ) : (
              <div className="p-6 bg-slate-50 rounded-2xl text-center text-sm text-slate-500">
                Đang nạp báo cáo chi tiết...
              </div>
            )}

            {/* Internal Notes Box */}
            <div className="bg-signal-offwhite rounded-2xl p-5 border border-slate-200">
              <label className="block text-xs font-bold uppercase text-signal-navy mb-2">
                Ghi chú đánh giá nội bộ (Internal Notes)
              </label>
              <textarea
                rows={3}
                value={internalNotesEdit}
                onChange={(e) => setInternalNotesEdit(e.target.value)}
                placeholder="Thêm đánh giá về thái độ, lương kỳ vọng, câu hỏi phỏng vấn vòng 1..."
                className="w-full bg-white text-xs rounded-xl p-3 border border-slate-200 focus:outline-none focus:border-signal-navy mb-3"
              />
              <div className="flex justify-end">
                <Button variant="primary" size="sm" onClick={handleSaveNotes}>
                  Lưu ghi chú đánh giá
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Recruiter AI Interview Guide Modal */}
      <Modal
        isOpen={!!interviewGuideApp}
        onClose={() => setInterviewGuideApp(null)}
        title={`AI Copilot Phỏng vấn: ${interviewGuideApp?.candidateName || ''}`}
        subtitle={`Vị trí: ${interviewGuideApp?.jobTitle || ''}`}
        maxWidth="2xl"
      >
        {isLoadingGuide ? (
          <div className="py-12 text-center text-sm text-signal-slate">
            AI đang phân tích CV, khoảng cách kỹ năng và tạo bộ câu hỏi phỏng vấn riêng...
          </div>
        ) : interviewGuide ? (
          <div className="space-y-5">
            <div className="p-4 rounded-2xl bg-signal-navy text-white space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-signal-lime uppercase">Nhận xét tổng quan</span>
                <span className="text-[10px] font-mono text-slate-300">{interviewGuide.modelVersion}</span>
              </div>
              <p className="text-xs sm:text-sm text-slate-100 leading-relaxed">
                {interviewGuide.executiveSummary}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-2xl bg-signal-mint/10 border border-signal-mint/30 space-y-2">
                <h4 className="font-heading font-bold text-sm text-teal-900">Điểm mạnh của ứng viên</h4>
                <ul className="space-y-1 text-xs text-teal-800 list-disc pl-4">
                  {interviewGuide.strengths.map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ul>
              </div>
              <div className="p-4 rounded-2xl bg-signal-gold/15 border border-signal-gold/40 space-y-2">
                <h4 className="font-heading font-bold text-sm text-amber-900">Điểm cần kiểm chứng</h4>
                <ul className="space-y-1 text-xs text-amber-900 list-disc pl-4">
                  {interviewGuide.risksToVerify.map((r, idx) => (
                    <li key={idx}>{r}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-signal-offwhite border border-slate-200 space-y-3">
              <h4 className="font-heading font-bold text-sm text-signal-navy">
                Bộ câu hỏi phỏng vấn gợi ý ({interviewGuide.interviewQuestions.length} câu)
              </h4>
              <ol className="space-y-2 text-xs text-slate-700 list-decimal pl-5 leading-relaxed">
                {interviewGuide.interviewQuestions.map((q, idx) => (
                  <li key={idx}>{q}</li>
                ))}
              </ol>
            </div>
          </div>
        ) : (
          <div className="p-6 text-center text-sm text-rose-600">
            Không thể tạo gợi ý phỏng vấn lúc này.
          </div>
        )}
      </Modal>

      {/* Interview Scheduling Modal */}
      <Modal
        isOpen={!!scheduleModalApp}
        onClose={() => !isScheduling && setScheduleModalApp(null)}
        title={`Đặt lịch phỏng vấn: ${scheduleModalApp?.candidateName || ''}`}
        subtitle={`Vị trí: ${scheduleModalApp?.jobTitle || ''}`}
        maxWidth="md"
      >
        <form onSubmit={handleSubmitSchedule} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase text-signal-slate mb-1.5">
              Ngày & Giờ phỏng vấn
            </label>
            <input
              type="datetime-local"
              required
              value={interviewDateTime}
              onChange={(e) => setInterviewDateTime(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-signal-slate mb-1.5">
              Hình thức phỏng vấn
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setInterviewMode('online')}
                className={`py-2 rounded-xl text-xs font-semibold border ${interviewMode === 'online'
                  ? 'bg-signal-navy text-white border-signal-navy'
                  : 'bg-white text-signal-slate border-slate-200'
                  }`}
              >
                Trực tuyến (Online)
              </button>
              <button
                type="button"
                onClick={() => setInterviewMode('offline')}
                className={`py-2 rounded-xl text-xs font-semibold border ${interviewMode === 'offline'
                  ? 'bg-signal-navy text-white border-signal-navy'
                  : 'bg-white text-signal-slate border-slate-200'
                  }`}
              >
                Trực tiếp (Offline)
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-signal-slate mb-1.5">
              {interviewMode === 'online' ? 'Link phòng họp (Google Meet / Zoom)' : 'Địa chỉ phỏng vấn'}
            </label>
            <input
              type="text"
              required
              value={interviewLocation}
              onChange={(e) => setInterviewLocation(e.target.value)}
              placeholder={interviewMode === 'online' ? 'https://meet.google.com/...' : 'Tầng 5, Tòa nhà...'}
              className="w-full px-3.5 py-2.5 text-sm bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-signal-slate mb-1.5">
              Lời nhắn cho ứng viên (không bắt buộc)
            </label>
            <textarea
              rows={2}
              value={interviewNote}
              onChange={(e) => setInterviewNote(e.target.value)}
              placeholder="Vui lòng chuẩn bị laptop hoặc portfolio sản phẩm..."
              className="w-full px-3.5 py-2.5 text-sm bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setScheduleModalApp(null)}>
              Hủy
            </Button>
            <Button type="submit" variant="lime" isLoading={isScheduling}>
              Xác nhận & Gửi thư mời
            </Button>
          </div>
        </form>
      </Modal>

      {/* Direct Chat Modal */}
      <Modal
        isOpen={!!chatApp}
        onClose={() => setChatApp(null)}
        title={`Trao đổi với: ${chatApp?.candidateName || ''}`}
        subtitle={`Vị trí: ${chatApp?.jobTitle || ''}`}
        maxWidth="md"
      >
        <div className="space-y-4">
          <div className="space-y-2 max-h-64 overflow-y-auto p-3 rounded-2xl bg-signal-offwhite border border-slate-200">
            {chatMessages.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-6">Chưa có tin nhắn nào.</p>
            ) : (
              chatMessages.map((m) => (
                <div
                  key={m.id}
                  className={`p-3 rounded-xl text-xs ${
                    m.senderRole === 'recruiter' || m.senderRole === 'admin'
                      ? 'bg-signal-navy text-white ml-6'
                      : 'bg-white border border-slate-200 mr-6'
                  }`}
                >
                  <div className="font-semibold opacity-80">{m.senderName}</div>
                  <p className="mt-0.5">{m.content}</p>
                </div>
              ))
            )}
          </div>
          <form onSubmit={handleSendChat} className="flex gap-2">
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Nhập tin nhắn gửi ứng viên..."
              className="flex-1 px-3.5 py-2 text-xs bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
            />
            <Button type="submit" variant="lime" size="sm" isLoading={isSendingChat}>
              Gửi
            </Button>
          </form>
        </div>
      </Modal>

      {/* Talent Pool Search Modal */}
      <Modal
        isOpen={showTalentPool}
        onClose={() => setShowTalentPool(false)}
        title="Tìm kiếm Ứng viên chủ động (Talent Pool)"
        subtitle="Tra cứu nhanh các hồ sơ CV đã phân tích hoàn tất trên hệ thống theo kỹ năng hoặc chức danh."
        maxWidth="2xl"
      >
        <div className="space-y-4">
          <form onSubmit={handleSearchTalentPool} className="flex gap-2">
            <input
              type="text"
              value={talentQuery}
              onChange={(e) => setTalentQuery(e.target.value)}
              placeholder="Nhập kỹ năng, chức danh (VD: Kế toán, ReactJS, Python, Marketing...)"
              className="flex-1 px-3.5 py-2 text-sm bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
            />
            <Button type="submit" variant="primary" size="sm" isLoading={isSearchingTalent}>
              Tìm kiếm
            </Button>
          </form>

          <div className="space-y-3 max-h-96 overflow-y-auto">
            {talentResults.length === 0 ? (
              <p className="text-xs text-signal-slate text-center py-6">
                Không tìm thấy ứng viên phù hợp từ khóa.
              </p>
            ) : (
              talentResults.map((cand) => (
                <div key={cand.cvId} className="p-4 rounded-2xl bg-signal-offwhite border border-slate-200 space-y-2">
                  <div>
                    <div className="font-heading font-bold text-sm text-signal-navy">{cand.candidateName}</div>
                    <div className="text-xs text-signal-slate">
                      {cand.title} · {cand.location} · {cand.yearsOfExperience} năm kinh nghiệm
                    </div>
                  </div>
                  {cand.summary && <p className="text-xs text-slate-600 line-clamp-2">{cand.summary}</p>}
                  <div className="flex flex-wrap gap-1.5">
                    {cand.hardSkills.slice(0, 6).map((sk) => (
                      <span key={sk} className="px-2 py-0.5 rounded-full text-[11px] bg-white border border-slate-200 text-signal-navy">
                        {sk}
                      </span>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};
