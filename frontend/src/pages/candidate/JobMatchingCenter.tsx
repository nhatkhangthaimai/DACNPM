import React, { useState, useEffect } from 'react';
import { apiService } from '../../services/api';
import { Job, CV, MatchScoreBreakdown } from '../../types';
import { PageHeader } from '../../components/layout/PageHeader';
import { SkillGapPanel } from '../../components/ui/SkillGapPanel';
import { Button } from '../../components/ui/Button';
import { Sparkles, AlertTriangle, Cpu, FileText, Briefcase } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export const JobMatchingCenter: React.FC = () => {
  const { user } = useAuth();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [cvs, setCvs] = useState<CV[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string>('');
  const [selectedCvId, setSelectedCvId] = useState<string>('');
  const [isMatching, setIsMatching] = useState(false);
  const [matchResult, setMatchResult] = useState<MatchScoreBreakdown | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // AI Mock Interview Coach states
  const [mockQuestion, setMockQuestion] = useState('Hãy chia sẻ một dự án hoặc công việc thực tế tiêu biểu nhất mà bạn đã trực tiếp giải quyết?');
  const [mockAnswer, setMockAnswer] = useState('');
  const [isEvaluatingMock, setIsEvaluatingMock] = useState(false);
  const [mockFeedback, setMockFeedback] = useState<{
    score: number;
    strengths: string[];
    improvements: string[];
    sampleBetterAnswer: string;
    modelVersion: string;
  } | null>(null);

  const handleEvaluateMock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mockAnswer.trim()) return;
    setIsEvaluatingMock(true);
    try {
      const res = await apiService.evaluateMockInterview({
        jobTitle: currentJob?.title || 'Vị trí ứng tuyển',
        question: mockQuestion,
        answer: mockAnswer,
        cvId: currentCv?.id,
        cvSkills: currentCv?.parsedData?.hardSkills || [],
      });
      setMockFeedback(res);
    } catch {
      setMockFeedback(null);
    } finally {
      setIsEvaluatingMock(false);
    }
  };

  useEffect(() => {
    if (!user?.id) {
      setCvs([]);
      setSelectedCvId('');
      setMatchResult(null);
      setErrorMessage(null);
      return;
    }

    let cancelled = false;
    setErrorMessage(null);
    Promise.all([
      apiService.getJobs(),
      apiService.getCandidateCVs(user.id),
    ])
      .then(([jobsData, cvsData]) => {
        if (cancelled) return;
        setJobs(jobsData);
        setCvs(cvsData);
        const initialJob = jobsData.length > 0 ? jobsData[0] : null;
        const initialCv = cvsData.length > 0 ? (cvsData.find(c => c.isPrimary) || cvsData[0]) : null;

        setSelectedJobId(initialJob ? initialJob.id : '');
        setSelectedCvId(initialCv ? initialCv.id : '');

        // Compute initial match if valid
        if (initialJob && initialCv && initialCv.extractionStatus === 'completed' && initialCv.parsedData) {
          const initialResult = apiService.calculateMatchScore(initialCv, initialJob);
          setMatchResult(initialResult);
        } else {
          setMatchResult(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setErrorMessage('Không thể tải danh sách việc làm hoặc CV. Vui lòng thử lại.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const currentJob = jobs.find(j => j.id === selectedJobId);
  const currentCv = cvs.find(c => c.id === selectedCvId);

  const isCvValid = currentCv?.extractionStatus === 'completed' && Boolean(currentCv?.parsedData);
  const isCvFailed = currentCv?.extractionStatus === 'failed' || currentCv?.extractionStatus === 'extraction_failed';
  const isCvProcessing = currentCv?.extractionStatus === 'processing' || currentCv?.extractionStatus === 'pending';

  // Instant recalculation when candidate chooses another CV
  const handleSelectCv = (cvId: string) => {
    setSelectedCvId(cvId);
    setErrorMessage(null);
    const newCv = cvs.find(c => c.id === cvId);
    if (newCv && currentJob && newCv.extractionStatus === 'completed' && newCv.parsedData) {
      const instantResult = apiService.calculateMatchScore(newCv, currentJob);
      setMatchResult(instantResult);
    } else {
      setMatchResult(null);
    }
  };

  // Instant recalculation when candidate chooses another Job
  const handleSelectJob = (jobId: string) => {
    setSelectedJobId(jobId);
    setErrorMessage(null);
    const newJob = jobs.find(j => j.id === jobId);
    if (currentCv && newJob && currentCv.extractionStatus === 'completed' && currentCv.parsedData) {
      const instantResult = apiService.calculateMatchScore(currentCv, newJob);
      setMatchResult(instantResult);
    } else {
      setMatchResult(null);
    }
  };

  const handleRunMatch = async () => {
    if (!currentJob || !currentCv) return;

    if (!isCvValid) {
      setErrorMessage("Không thể tính điểm do dữ liệu CV chưa được trích xuất chính xác hoặc bị lỗi.");
      setMatchResult(null);
      return;
    }

    setIsMatching(true);
    setErrorMessage(null);

    try {
      // Try backend endpoint first (with proper camelCase normalization in apiService)
      const result = await apiService.calculateMatchViaBackend(currentCv.id, currentJob.id);
      setMatchResult(result);
    } catch (err: any) {
      console.warn("Backend match call returned error or offline, fallback to honest local calculation:", err);
      if (err.response?.data?.detail?.status === 'blocked') {
        setErrorMessage(err.response.data.detail.message || "Quá trình so khớp bị chặn do dữ liệu CV không hợp lệ.");
        setMatchResult(null);
      } else {
        // Honest local calculation
        const localResult = apiService.calculateMatchScore(currentCv, currentJob);
        setMatchResult(localResult);
      }
    } finally {
      setIsMatching(false);
    }
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="Trung tâm So khớp AI & Phân tích Khoảng cách Kỹ năng"
        subtitle="Chọn bất kỳ CV nào trong hồ sơ của bạn và một tin tuyển dụng mục tiêu để chạy mô hình Hybrid Matching đa tiêu chí."
        badge="Gemini Hybrid Engine"
      />

      {/* Selector Control Panel */}
      <div className="bg-white p-6 sm:p-8 rounded-3xl border border-slate-200/80 shadow-sm space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* CV Selector */}
          <div>
            <label className="block text-xs font-semibold uppercase text-signal-slate mb-2 flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-signal-navy" />
              Chọn CV của bạn để so khớp
            </label>
            {cvs.length > 0 ? (
              <select
                value={selectedCvId}
                onChange={(e) => handleSelectCv(e.target.value)}
                className="w-full bg-signal-offwhite text-sm font-semibold rounded-2xl px-4 py-3 border border-slate-200 focus:outline-none focus:border-signal-navy cursor-pointer"
              >
                {cvs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fileName} {c.isPrimary ? '(CV Chính)' : ''} {c.extractionStatus !== 'completed' ? `[${c.extractionStatus}]` : ''}
                  </option>
                ))}
              </select>
            ) : (
              <p className="text-xs text-rose-600">Chưa có CV nào được tải lên trong hồ sơ.</p>
            )}

            {/* CV Validity Indicator */}
            {currentCv && (
              <div className="mt-2.5">
                {isCvValid ? (
                  <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1">
                    ✓ CV đã được phân tích thành công ({currentCv.parsedData?.hardSkills.length || 0} kỹ năng)
                  </span>
                ) : isCvFailed ? (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">CV chưa được trích xuất chính xác hoặc bị lỗi định dạng.</p>
                      <p className="mt-0.5 text-rose-600">Hệ thống chặn tính điểm để tránh tạo ra kết quả giả mạo. Vui lòng tải lại CV hợp lệ.</p>
                    </div>
                  </div>
                ) : isCvProcessing ? (
                  <span className="text-xs text-amber-700 font-semibold flex items-center gap-1">
                    ⏳ CV đang được xử lý bởi AI, vui lòng đợi hoàn tất...
                  </span>
                ) : null}
              </div>
            )}
          </div>

          {/* Job Selector */}
          <div>
            <label className="block text-xs font-semibold uppercase text-signal-slate mb-2 flex items-center gap-1.5">
              <Briefcase className="w-4 h-4 text-signal-navy" />
              Chọn Vị trí tuyển dụng mục tiêu (Target JD)
            </label>
            <select
              value={selectedJobId}
              onChange={(e) => handleSelectJob(e.target.value)}
              className="w-full bg-signal-offwhite text-sm font-semibold rounded-2xl px-4 py-3 border border-slate-200 focus:outline-none focus:border-signal-navy cursor-pointer"
            >
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.companyName} – {j.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Global Error Banner */}
        {errorMessage && (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl text-sm text-rose-800 flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-4 border-t border-slate-100">
          <div className="flex items-center gap-2 text-xs text-signal-slate">
            <Cpu className="w-4 h-4 text-signal-lime-dark" />
            <span>Trọng số chuẩn: Hard Skills (50%) · Semantic Cosine (30%) · Kinh nghiệm (20%)</span>
          </div>

          <Button
            variant="lime"
            size="md"
            isLoading={isMatching}
            disabled={!isCvValid || isMatching}
            onClick={handleRunMatch}
            icon={<Sparkles className="w-4 h-4 text-signal-navy" />}
          >
            {isMatching ? 'Đang so khớp đa tiêu chí...' : 'Chạy Phân tích So khớp AI'}
          </Button>
        </div>
      </div>

      {/* Match Result Output */}
      {matchResult && isCvValid ? (
        <SkillGapPanel
          breakdown={matchResult}
          jobTitle={currentJob?.title}
          candidateName={currentCv?.parsedData?.fullName || user?.fullName || 'Ứng viên'}
        />
      ) : !matchResult && isCvValid ? (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-8 sm:p-12 text-center space-y-4 shadow-sm">
          <div className="w-14 h-14 bg-signal-lime/20 text-[#557512] rounded-2xl flex items-center justify-center mx-auto">
            <Sparkles className="w-7 h-7" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h3 className="font-heading font-bold text-lg text-signal-navy">
              Sẵn sàng phân tích độ tương thích
            </h3>
            <p className="text-sm text-signal-slate">
              Nhấn nút <strong className="text-signal-navy">"Chạy Phân tích So khớp AI"</strong> để hệ thống đối sánh kỹ năng và kinh nghiệm giữa hồ sơ của bạn với vị trí tuyển dụng mục tiêu.
            </p>
          </div>
        </div>
      ) : null}

      {/* AI Mock Interview Coach */}
      {isCvValid && (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-8 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="font-heading font-bold text-lg text-signal-navy flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-[#5942be]" />
                Phỏng vấn thử với AI (Mock Interview Coach)
              </h3>
              <p className="text-xs text-signal-slate mt-0.5">
                Luyện trả lời câu hỏi phỏng vấn theo vị trí <strong>{currentJob?.title || 'đã chọn'}</strong> và nhận chấm điểm + gợi ý theo mô hình STAR.
              </p>
            </div>
          </div>

          <form onSubmit={handleEvaluateMock} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold uppercase text-signal-slate mb-1">
                Câu hỏi phỏng vấn
              </label>
              <input
                type="text"
                value={mockQuestion}
                onChange={(e) => setMockQuestion(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-signal-slate mb-1">
                Câu trả lời của bạn
              </label>
              <textarea
                rows={3}
                required
                value={mockAnswer}
                onChange={(e) => setMockAnswer(e.target.value)}
                placeholder="Nhập câu trả lời của bạn (nên nêu rõ bối cảnh, hành động bạn làm và kết quả đạt được)..."
                className="w-full px-3.5 py-2.5 text-sm bg-signal-offwhite border border-slate-200 rounded-xl focus:outline-none focus:border-signal-navy"
              />
            </div>
            <Button type="submit" variant="primary" size="sm" isLoading={isEvaluatingMock}>
              {isEvaluatingMock ? 'AI đang chấm điểm...' : 'Chấm điểm câu trả lời'}
            </Button>
          </form>

          {mockFeedback && (
            <div className="p-5 rounded-2xl bg-signal-offwhite border border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-heading font-bold text-base text-signal-navy">
                  Điểm phỏng vấn thử: <span className="text-[#5942be]">{mockFeedback.score}/100</span>
                </span>
                <span className="text-[10px] font-mono text-signal-slate">{mockFeedback.modelVersion}</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1">
                  <div className="font-bold text-emerald-900">Điểm làm tốt:</div>
                  <ul className="list-disc pl-4 text-emerald-800 space-y-0.5">
                    {mockFeedback.strengths.map((s, i) => <li key={i}>{s}</li>)}
                  </ul>
                </div>
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1">
                  <div className="font-bold text-amber-900">Cần cải thiện:</div>
                  <ul className="list-disc pl-4 text-amber-800 space-y-0.5">
                    {mockFeedback.improvements.map((s, i) => <li key={i}>{s}</li>)}
                  </ul>
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-white border border-slate-200 text-xs space-y-1">
                <div className="font-bold text-signal-navy">Gợi ý câu trả lời mẫu hay hơn:</div>
                <p className="text-slate-700 leading-relaxed">{mockFeedback.sampleBetterAnswer}</p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
