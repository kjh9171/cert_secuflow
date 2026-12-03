import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  FileCheck,
  FileText,
  FolderUp,
  ListChecks,
  Plus,
  Printer,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { ApiError } from '../lib/api';
import { formatKoreaTime } from '../shared/risk';
import type {
  AiExecutiveReportResponse,
  CiaGrade,
  OpsCategory,
  OpsReport,
  OpsStage,
  WorkspaceSnapshot,
} from '../shared/types';
import { StatusBadge } from './StatusBadge';

interface OpsCenterViewProps {
  workspace: WorkspaceSnapshot;
  canWrite: boolean;
  canApprove: boolean;
  periodLabel: string;
  onCreateReport: (payload: {
    title: string;
    category: OpsCategory;
    stage?: OpsStage;
    severity: CiaGrade;
    rawInput: string;
    sourceType?: '직접작성' | '파일업로드' | 'AI생성보고서';
    sourceFileName?: string;
    cleanedSummary?: string;
    observationNote?: string;
    actionItems?: string[];
    mappedAssetIds?: string[];
    mappedLaws?: string[];
    aiAssisted?: boolean;
  }) => Promise<OpsReport>;
  onUpdateReport: (
    id: string,
    payload: Partial<{
      title: string;
      category: OpsCategory;
      stage: OpsStage;
      severity: CiaGrade;
      cleanedSummary: string;
      observationNote: string;
      actionItems: string[];
      mappedAssetIds: string[];
      mappedLaws: string[];
      aiAssisted: boolean;
    }>
  ) => Promise<void>;
  onDeleteReport: (id: string) => Promise<void>;
  onAiTriage: (
    rawText: string,
    titleHint?: string
  ) => Promise<{
    title: string;
    category: OpsCategory;
    severity: CiaGrade;
    cleanedSummary: string;
    observationNote: string;
    actionItems: string[];
    mappedAssetIds: string[];
    mappedLaws: string[];
  }>;
  onAiGenerateExecReport: (
    periodLabel: string,
    focusNotes?: string
  ) => Promise<AiExecutiveReportResponse>;
  onIssueExecReport: (executiveBrief?: string) => Promise<void>;
}

const STAGES: OpsStage[] = ['접수됨', '관찰중', '정리완료', '보고완료'];
const CATEGORIES: OpsCategory[] = [
  '정기운영점검',
  '침해·이상징후',
  '개인정보·법무',
  '변경·접근통제',
  'AI·섀도우IT',
];

function stageTone(stage: OpsStage): 'neutral' | 'info' | 'warning' | 'success' {
  if (stage === '보고완료') return 'success';
  if (stage === '정리완료') return 'info';
  if (stage === '관찰중') return 'warning';
  return 'neutral';
}

function severityTone(sev: CiaGrade): 'danger' | 'warning' | 'neutral' {
  if (sev === '상') return 'danger';
  if (sev === '중') return 'warning';
  return 'neutral';
}

export function OpsCenterView({
  workspace,
  canWrite,
  canApprove,
  periodLabel,
  onCreateReport,
  onUpdateReport,
  onDeleteReport,
  onAiTriage,
  onAiGenerateExecReport,
  onIssueExecReport,
}: OpsCenterViewProps) {
  const [stageFilter, setStageFilter] = useState<'ALL' | OpsStage>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | OpsCategory>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(
    workspace.opsReports[0]?.id ?? null
  );

  // Composer state (Upload / Submit)
  const [composerOpen, setComposerOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<OpsCategory>('정기운영점검');
  const [severity, setSeverity] = useState<CiaGrade>('중');
  const [rawInput, setRawInput] = useState('');
  const [sourceType, setSourceType] = useState<'직접작성' | '파일업로드'>('직접작성');
  const [sourceFileName, setSourceFileName] = useState<string | undefined>(undefined);
  const [cleanedSummary, setCleanedSummary] = useState('');
  const [observationNote, setObservationNote] = useState('');
  const [actionItemsText, setActionItemsText] = useState('');
  const [mappedAssetIds, setMappedAssetIds] = useState<string[]>([]);
  const [mappedLawsText, setMappedLawsText] = useState('');
  const [aiAssisted, setAiAssisted] = useState(false);
  const [triaging, setTriaging] = useState(false);
  const [triageError, setTriageError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Detail edit state
  const [editingObsNote, setEditingObsNote] = useState<string | null>(null);
  const [editingSummary, setEditingSummary] = useState<string | null>(null);
  const [newActionItem, setNewActionItem] = useState('');
  const [savingDetail, setSavingDetail] = useState(false);

  // Executive AI report modal/panel
  const [execModalOpen, setExecModalOpen] = useState(false);
  const [focusNotes, setFocusNotes] = useState('');
  const [execLoading, setExecLoading] = useState(false);
  const [execError, setExecError] = useState<string | null>(null);
  const [execDraft, setExecDraft] = useState<AiExecutiveReportResponse | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stageCounts = useMemo(() => {
    const counts: Record<OpsStage, number> = {
      접수됨: 0,
      관찰중: 0,
      정리완료: 0,
      보고완료: 0,
    };
    for (const r of workspace.opsReports) {
      counts[r.stage]++;
    }
    return counts;
  }, [workspace.opsReports]);

  const filteredReports = useMemo(() => {
    return workspace.opsReports.filter((r) => {
      if (stageFilter !== 'ALL' && r.stage !== stageFilter) return false;
      if (categoryFilter !== 'ALL' && r.category !== categoryFilter) return false;
      return true;
    });
  }, [workspace.opsReports, stageFilter, categoryFilter]);

  const selectedReport = useMemo(() => {
    return (
      filteredReports.find((r) => r.id === selectedId) ??
      workspace.opsReports.find((r) => r.id === selectedId) ??
      filteredReports[0] ??
      null
    );
  }, [filteredReports, workspace.opsReports, selectedId]);

  const resetComposer = () => {
    setTitle('');
    setCategory('정기운영점검');
    setSeverity('중');
    setRawInput('');
    setSourceType('직접작성');
    setSourceFileName(undefined);
    setCleanedSummary('');
    setObservationNote('');
    setActionItemsText('');
    setMappedAssetIds([]);
    setMappedLawsText('');
    setAiAssisted(false);
    setTriageError(null);
  };

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    const allowedExt = ['.txt', '.md', '.log', '.csv', '.json'];
    const lower = file.name.toLowerCase();
    if (!allowedExt.some((ext) => lower.endsWith(ext))) {
      setTriageError(
        '텍스트 기반 파일(.txt, .md, .log, .csv, .json)만 업로드할 수 있습니다.'
      );
      return;
    }
    if (file.size > 256 * 1024) {
      setTriageError('파일 크기는 256KB 이하만 지원합니다.');
      return;
    }
    const text = await file.text();
    setRawInput(text.slice(0, 50000));
    setSourceType('파일업로드');
    setSourceFileName(file.name);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^.]+$/, ''));
    }
    setTriageError(null);
  };

  const handleRunAiTriage = async () => {
    if (!rawInput.trim()) {
      setTriageError('먼저 운영현황 내용이나 로그 파일을 입력해 주세요.');
      return;
    }
    setTriaging(true);
    setTriageError(null);
    try {
      const res = await onAiTriage(rawInput, title.trim() || undefined);
      setTitle(res.title);
      setCategory(res.category);
      setSeverity(res.severity);
      setCleanedSummary(res.cleanedSummary);
      setObservationNote(res.observationNote);
      setActionItemsText(res.actionItems.join('\n'));
      setMappedAssetIds(res.mappedAssetIds);
      setMappedLawsText(res.mappedLaws.join(', '));
      setAiAssisted(true);
    } catch (err) {
      setTriageError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'AI 자동 정리에 실패했습니다.'
      );
    } finally {
      setTriaging(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !rawInput.trim()) {
      setTriageError('제목과 운영현황 원문을 입력해 주세요.');
      return;
    }
    setSubmitting(true);
    setTriageError(null);
    try {
      const created = await onCreateReport({
        title: title.trim(),
        category,
        stage: aiAssisted && cleanedSummary.trim() ? '정리완료' : '접수됨',
        severity,
        rawInput: rawInput.trim(),
        sourceType,
        sourceFileName,
        cleanedSummary: cleanedSummary.trim() || undefined,
        observationNote: observationNote.trim() || undefined,
        actionItems: actionItemsText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        mappedAssetIds,
        mappedLaws: mappedLawsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        aiAssisted,
      });
      setSelectedId(created.id);
      setEditingObsNote(null);
      setEditingSummary(null);
      resetComposer();
      setComposerOpen(false);
    } catch (err) {
      setTriageError(
        err instanceof Error ? err.message : '운영현황 등록 중 오류가 발생했습니다.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleGenerateExecReport = async () => {
    setExecLoading(true);
    setExecError(null);
    try {
      const res = await onAiGenerateExecReport(periodLabel, focusNotes.trim() || undefined);
      setExecDraft(res);
    } catch (err) {
      setExecError(
        err instanceof Error ? err.message : 'AI 종합 보고서 생성에 실패했습니다.'
      );
    } finally {
      setExecLoading(false);
    }
  };

  const handleSaveExecDraftAsOps = async () => {
    if (!execDraft) return;
    setSubmitting(true);
    try {
      const created = await onCreateReport({
        title: execDraft.title,
        category: '정기운영점검',
        stage: canApprove ? '보고완료' : '정리완료',
        severity: '상',
        rawInput: execDraft.fullReportMarkdown,
        sourceType: 'AI생성보고서',
        cleanedSummary: execDraft.executiveSummary,
        observationNote: execDraft.legalComplianceStatus,
        actionItems: execDraft.actionPlan,
        mappedLaws: ['개인정보보호법', '정보통신망법', 'AI 기본법', 'ISMS-P'],
        aiAssisted: true,
      });
      setSelectedId(created.id);
      setExecModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-xl p-5 border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            운영현황 업로드 → 실시간 관찰 → AI 자동 정리 → 경영진·감사 보고 파이프라인
          </p>
          <h1 className="text-xl font-bold text-slate-900 mt-0.5">
            보안 운영현황 접수 · 관찰 · 보고 센터
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                setComposerOpen((p) => !p);
                setTriageError(null);
              }}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              운영현황 올리기
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setExecModalOpen(true);
              setExecError(null);
            }}
            className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-4 h-4 text-indigo-300" />
            AI 경영진 보고서 생성
          </button>
          <button
            type="button"
            onClick={() => void onIssueExecReport(execDraft?.fullReportMarkdown)}
            className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4 text-indigo-600" />
            공식 보고서 발행
          </button>
        </div>
      </div>

      {/* 4-Stage Pipeline Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {STAGES.map((st, idx) => {
          const active = stageFilter === st;
          return (
            <button
              key={st}
              type="button"
              onClick={() => setStageFilter(active ? 'ALL' : st)}
              className={`text-left rounded-xl p-4 border transition-colors ${
                active
                  ? 'bg-indigo-50 border-indigo-400'
                  : 'bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-semibold">
                  {idx + 1}단계 · {st}
                </span>
                <StatusBadge label={st} tone={stageTone(st)} />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {stageCounts[st]}건
              </div>
            </button>
          );
        })}
      </div>

      {/* Upload / Submit Composer */}
      {composerOpen && (
        <form
          onSubmit={(e) => void handleSubmitReport(e)}
          className="bg-white rounded-xl p-6 border border-indigo-200 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                새 운영현황 올리기 (직접 입력 또는 로그·보고서 파일 업로드)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                점검 로그·장애 메모·법무 요청을 올린 뒤 &apos;AI 자동 분석·정리&apos;를 누르면 분류·심각도·법규·후속조치가 자동 구조화됩니다.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.log,.csv,.json"
                className="hidden"
                onChange={(e) => {
                  void handleFileUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <FolderUp className="w-3.5 h-3.5 text-indigo-600" />
                파일 불러오기 (.txt/.log/.csv)
              </button>
              <button
                type="button"
                disabled={triaging || !rawInput.trim()}
                onClick={() => void handleRunAiTriage()}
                className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {triaging ? 'AI 분석 중...' : 'AI 자동 분석·정리'}
              </button>
            </div>
          </div>

          {triageError && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{triageError}</span>
            </div>
          )}

          {sourceFileName && (
            <div className="text-xs text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2 flex items-center justify-between">
              <span>첨부된 원본 파일: {sourceFileName}</span>
              <button
                type="button"
                onClick={() => {
                  setSourceFileName(undefined);
                  setSourceType('직접작성');
                }}
                className="text-indigo-600 font-semibold hover:underline"
              >
                파일 표시 해제
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                운영현황 제목
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="예: 개발팀 AWS IAM 비정상 로그인 시도 및 S3 버킷 권한 변경 감지"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  분류
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as OpsCategory)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  중요도
                </label>
                <select
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as CiaGrade)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="상">상 (긴급)</option>
                  <option value="중">중 (주의)</option>
                  <option value="하">하 (일반)</option>
                </select>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              운영현황 원문 / 보안 로그 / 점검 메모
            </label>
            <textarea
              rows={4}
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              placeholder="발생 일시, 대상 시스템, 관찰된 이상징후, 점검 결과 또는 로그 원문을 자유롭게 붙여넣으세요..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-700">
                  정리 요약 (보고용)
                </label>
                {aiAssisted && (
                  <span className="text-[11px] font-medium text-indigo-700">
                    AI 생성 분석 초안 (담당자 검토 필요)
                  </span>
                )}
              </div>
              <textarea
                rows={3}
                value={cleanedSummary}
                onChange={(e) => setCleanedSummary(e.target.value)}
                placeholder="핵심 요약 (비워두면 원문 앞부분으로 자동 저장되며, AI 자동 정리 버튼으로 생성할 수 있습니다)"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                후속 조치 항목 (줄바꿈으로 구분)
              </label>
              <textarea
                rows={3}
                value={actionItemsText}
                onChange={(e) => setActionItemsText(e.target.value)}
                placeholder="1줄에 1개씩 후속 조치 항목 입력"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                관찰 및 법적 시한 메모
              </label>
              <input
                type="text"
                value={observationNote}
                onChange={(e) => setObservationNote(e.target.value)}
                placeholder="예: 침해사고 24시간 KISA 신고 대상 여부 추적 중"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                관련 법령 / ISMS-P 조항 (쉼표 구분)
              </label>
              <input
                type="text"
                value={mappedLawsText}
                onChange={(e) => setMappedLawsText(e.target.value)}
                placeholder="예: 개인정보보호법 제29조, 정보통신망법 제48조의3"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => {
                resetComposer();
                setComposerOpen(false);
              }}
              className="px-3.5 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting ? '등록 중...' : '운영현황 등록'}
            </button>
          </div>
        </form>
      )}

      {/* Main Split: Report Queue (Left) + Observation & Report Workspace (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left List */}
        <div className="xl:col-span-5 bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-slate-900">
              접수·관찰 목록 ({filteredReports.length}건)
            </span>
            <select
              aria-label="분류 필터"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | OpsCategory)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700"
            >
              <option value="ALL">전체 분류</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
            {filteredReports.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                조건에 해당하는 운영현황 기록이 없습니다.
              </div>
            ) : (
              filteredReports.map((r) => {
                const isSelected = selectedReport?.id === r.id;
                const reporter = workspace.members.find((m) => m.id === r.reporterId);
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(r.id);
                      setEditingObsNote(null);
                      setEditingSummary(null);
                    }}
                    className={`w-full text-left p-4 transition-colors ${
                      isSelected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-500">{r.id}</span>
                      <div className="flex items-center gap-1.5">
                        <StatusBadge label={`심각도 ${r.severity}`} tone={severityTone(r.severity)} />
                        <StatusBadge label={r.stage} tone={stageTone(r.stage)} />
                      </div>
                    </div>
                    <div className="text-xs font-bold text-slate-900 mt-1.5 line-clamp-2">
                      {r.title}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1.5 flex items-center justify-between">
                      <span>
                        {r.category} · {reporter?.name ?? r.reporterId} ({r.dept})
                      </span>
                      <span className="tabular-nums">{r.updatedAt.slice(0, 10)}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Detail / Observation / Report */}
        <div className="xl:col-span-7 bg-white rounded-xl border border-slate-200 p-6">
          {!selectedReport ? (
            <div className="py-16 text-center text-xs text-slate-400">
              좌측에서 운영현황 항목을 선택하거나 새 운영현황을 등록해 주세요.
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-slate-700">
                      {selectedReport.id}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedReport.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedReport.sourceType}</span>
                    {selectedReport.aiAssisted && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-indigo-700 font-medium">
                          AI 생성 분석 초안 포함
                        </span>
                      </>
                    )}
                  </div>
                  <h2 className="text-base font-bold text-slate-900 mt-1">
                    {selectedReport.title}
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    최종 갱신 {formatKoreaTime(selectedReport.updatedAt)}
                    {selectedReport.reportedAt
                      ? ` · 보고 확정 ${formatKoreaTime(selectedReport.reportedAt)}`
                      : ''}
                  </p>
                </div>

                {canWrite && (
                  <button
                    type="button"
                    onClick={() => void onDeleteReport(selectedReport.id)}
                    aria-label="운영현황 삭제"
                    className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Stage Stepper */}
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-2">
                  처리 단계 전환 (관찰 → 정리 → 최종 보고)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {STAGES.map((st) => {
                    const isCurrent = selectedReport.stage === st;
                    const disabled =
                      !canWrite || (st === '보고완료' && !canApprove);
                    return (
                      <button
                        key={st}
                        type="button"
                        disabled={disabled || isCurrent}
                        onClick={() => void onUpdateReport(selectedReport.id, { stage: st })}
                        className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                          isCurrent
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-50'
                        }`}
                      >
                        {st}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Cleaned Summary (Organize) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-indigo-600" />
                    정리 요약 (보고서 반영 본문)
                  </span>
                  {canWrite && editingSummary === null && (
                    <button
                      type="button"
                      onClick={() => setEditingSummary(selectedReport.cleanedSummary)}
                      className="text-xs font-semibold text-indigo-600 hover:underline"
                    >
                      편집
                    </button>
                  )}
                </div>
                {editingSummary !== null ? (
                  <div className="space-y-2">
                    <textarea
                      rows={3}
                      value={editingSummary}
                      onChange={(e) => setEditingSummary(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-indigo-300 text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingSummary(null)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                      >
                        취소
                      </button>
                      <button
                        type="button"
                        disabled={savingDetail}
                        onClick={async () => {
                          setSavingDetail(true);
                          try {
                            await onUpdateReport(selectedReport.id, {
                              cleanedSummary: editingSummary,
                            });
                            setEditingSummary(null);
                          } finally {
                            setSavingDetail(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
                      >
                        저장
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
                    {selectedReport.cleanedSummary}
                  </div>
                )}
              </div>

              {/* Observation Notes */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <ClipboardCheck className="w-3.5 h-3.5 text-amber-600" />
                    관찰 메모 · 추적 기록
                  </span>
                  {canWrite && editingObsNote === null && (
                    <button
                      type="button"
                      onClick={() => setEditingObsNote(selectedReport.observationNote)}
                      className="text-xs font-semibold text-indigo-600 hover:underline"
                    >
                      관찰 기록 수정
                    </button>
                  )}
                </div>
                {editingObsNote !== null ? (
                  <div className="space-y-2">
                    <textarea
                      rows={3}
                      value={editingObsNote}
                      onChange={(e) => setEditingObsNote(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-indigo-300 text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingObsNote(null)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                      >
                        취소
                      </button>
                      <button
                        type="button"
                        disabled={savingDetail}
                        onClick={async () => {
                          setSavingDetail(true);
                          try {
                            await onUpdateReport(selectedReport.id, {
                              observationNote: editingObsNote,
                            });
                            setEditingObsNote(null);
                          } finally {
                            setSavingDetail(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
                      >
                        관찰 메모 저장
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-lg bg-amber-50/60 border border-amber-200 text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
                    {selectedReport.observationNote || '추가 관찰 메모가 없습니다.'}
                  </div>
                )}
              </div>

              {/* Action Items */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <ListChecks className="w-3.5 h-3.5 text-emerald-600" />
                  후속 조치 계획 ({selectedReport.actionItems.length}건)
                </div>
                <ul className="space-y-1.5">
                  {selectedReport.actionItems.map((act, idx) => (
                    <li
                      key={`${idx}-${act.slice(0, 10)}`}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800"
                    >
                      <span className="flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                        <span>{act}</span>
                      </span>
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() =>
                            void onUpdateReport(selectedReport.id, {
                              actionItems: selectedReport.actionItems.filter(
                                (_, i) => i !== idx
                              ),
                            })
                          }
                          className="text-slate-400 hover:text-rose-600 text-[11px] shrink-0"
                        >
                          삭제
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {canWrite && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newActionItem}
                      onChange={(e) => setNewActionItem(e.target.value)}
                      placeholder="후속 조치 항목 추가..."
                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        if (!newActionItem.trim()) return;
                        await onUpdateReport(selectedReport.id, {
                          actionItems: [...selectedReport.actionItems, newActionItem.trim()],
                        });
                        setNewActionItem('');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-semibold whitespace-nowrap"
                    >
                      추가
                    </button>
                  </div>
                )}
              </div>

              {/* Linked Assets, Laws, Raw Input */}
              <div className="pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="font-semibold text-slate-600">연계 정보자산:</span>{' '}
                  <span className="font-mono text-slate-800">
                    {selectedReport.mappedAssetIds.length > 0
                      ? selectedReport.mappedAssetIds.join(', ')
                      : '없음'}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-slate-600">관련 법령·통제:</span>{' '}
                  <span className="text-slate-800">
                    {selectedReport.mappedLaws.length > 0
                      ? selectedReport.mappedLaws.join(' · ')
                      : '미지정'}
                  </span>
                </div>
              </div>

              <details className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <summary className="cursor-pointer font-semibold text-slate-700">
                  업로드 원문 보기
                </summary>
                <pre className="mt-2 whitespace-pre-wrap font-mono text-[11px] text-slate-600 overflow-x-auto">
                  {selectedReport.rawInput}
                </pre>
              </details>
            </div>
          )}
        </div>
      </div>

      {/* Executive AI Report Generator Modal */}
      {execModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-indigo-600" />
                  AI 경영진·CISO 통합 보안 보고서 생성
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  실시간 자산·위험·퇴직통제·취약점·법규 준수율과 운영현황 기록을 종합하여 보고서 초안을 작성합니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExecModalOpen(false)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800"
              >
                닫기
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={focusNotes}
                  onChange={(e) => setFocusNotes(e.target.value)}
                  placeholder="보고 강조 사항 (예: 연말 ISMS-P 사후심사 대비 및 AI 기본법 준수 현황 중점 보고)"
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
                <button
                  type="button"
                  disabled={execLoading}
                  onClick={() => void handleGenerateExecReport()}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {execLoading ? 'AI 초안 작성 중...' : '보고서 초안 생성'}
                </button>
              </div>

              {execError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {execError}
                </div>
              )}

              {execDraft && (
                <div className="space-y-4 border-t border-slate-100 pt-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900">{execDraft.title}</h3>
                    <span className="text-[11px] font-medium text-indigo-700">
                      AI 생성 분석 초안 (담당자 검토 필요)
                    </span>
                  </div>

                  <div className="p-3.5 rounded-lg bg-indigo-50/60 border border-indigo-200 text-xs text-slate-800 leading-relaxed">
                    <div className="font-bold text-indigo-900 mb-1">핵심 요약</div>
                    {execDraft.executiveSummary}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="font-bold text-slate-800 mb-1.5">주요 식별 위험</div>
                      <ul className="space-y-1 list-disc list-inside text-slate-700">
                        {execDraft.keyRisks.map((k, i) => (
                          <li key={i}>{k}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="font-bold text-slate-800 mb-1.5">권고 조치 계획</div>
                      <ul className="space-y-1 list-disc list-inside text-slate-700">
                        {execDraft.actionPlan.map((k, i) => (
                          <li key={i}>{k}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800">
                    <div className="font-bold text-slate-800 mb-1">
                      법규 컴플라이언스 현황 (개인정보보호법·정보통신망법·AI 기본법)
                    </div>
                    <p className="leading-relaxed">{execDraft.legalComplianceStatus}</p>
                  </div>

                  <div className="p-4 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
                    {execDraft.fullReportMarkdown}
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setExecModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600"
              >
                닫기
              </button>
              {execDraft && (
                <>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleSaveExecDraftAsOps()}
                    className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <FileCheck className="w-3.5 h-3.5" />
                    운영현황 센터에 보고 저장
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await onIssueExecReport(execDraft.fullReportMarkdown);
                      setExecModalOpen(false);
                    }}
                    className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    공식 결재문서 발행·인쇄
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
