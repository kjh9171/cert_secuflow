import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Clock,
  FileWarning,
  Plus,
  Scale,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { ApiError } from '../lib/api';
import type {
  AiComplianceReviewResponse,
  ComplianceItem,
  ComplianceLaw,
  ComplianceStatus,
  WorkspaceSnapshot,
} from '../shared/types';
import { StatusBadge } from './StatusBadge';

interface ComplianceViewProps {
  workspace: WorkspaceSnapshot;
  isAdmin: boolean;
  onCreateItem: (payload: {
    law: ComplianceLaw;
    article: string;
    title: string;
    deadlineOrCycle?: string;
    requirement: string;
    penaltySummary?: string;
    status?: ComplianceStatus;
    ownerId?: string | null;
    evidenceNote?: string;
  }) => Promise<void>;
  onUpdateItem: (
    id: string,
    payload: {
      status?: ComplianceStatus;
      evidenceNote?: string;
      ownerId?: string | null;
    }
  ) => Promise<void>;
  onAiReviewItem: (
    complianceId: string,
    scenarioNote?: string
  ) => Promise<AiComplianceReviewResponse>;
  onEscalateToOps: (prefillTitle: string, prefillBody: string) => Promise<void>;
}

const LAW_TABS: Array<'ALL' | ComplianceLaw> = [
  'ALL',
  '개인정보보호법',
  '정보통신망법',
  'AI 기본법',
  'ISMS-P · 기타',
];

function complianceTone(
  status: ComplianceStatus
): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === '준수') return 'success';
  if (status === '보완필요') return 'warning';
  if (status === '미준수') return 'danger';
  return 'neutral';
}

function addHoursFormatted(isoLocal: string, hours: number): {
  deadlineText: string;
  remainingText: string;
  overdue: boolean;
} {
  const base = new Date(isoLocal);
  if (Number.isNaN(base.getTime())) {
    return { deadlineText: '-', remainingText: '-', overdue: false };
  }
  const deadline = new Date(base.getTime() + hours * 3600 * 1000);
  const diffMs = deadline.getTime() - Date.now();
  const absHours = Math.floor(Math.abs(diffMs) / 3600000);
  const absMins = Math.floor((Math.abs(diffMs) % 3600000) / 60000);

  const deadlineText = deadline.toLocaleString('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  if (diffMs >= 0) {
    return {
      deadlineText,
      remainingText: `남은 시간 ${absHours}시간 ${absMins}분`,
      overdue: false,
    };
  }
  return {
    deadlineText,
    remainingText: `기한 경과 (${absHours}시간 ${absMins}분 초과)`,
    overdue: true,
  };
}

export function ComplianceView({
  workspace,
  isAdmin,
  onCreateItem,
  onUpdateItem,
  onAiReviewItem,
  onEscalateToOps,
}: ComplianceViewProps) {
  const [lawFilter, setLawFilter] = useState<'ALL' | ComplianceLaw>('ALL');
  const [editingEvidence, setEditingEvidence] = useState<Record<string, string>>({});
  const [newFormOpen, setNewFormOpen] = useState(false);

  // Add item state
  const [newLaw, setNewLaw] = useState<ComplianceLaw>('개인정보보호법');
  const [newArticle, setNewArticle] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newCycle, setNewCycle] = useState('');
  const [newReq, setNewReq] = useState('');
  const [newPenalty, setNewPenalty] = useState('');

  // Incident Statutory Calculator (24h KISA + 72h PIPC)
  const [detectedAtLocal, setDetectedAtLocal] = useState(() => {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    return now.toISOString().slice(0, 16);
  });
  const [incidentScope, setIncidentScope] = useState<'INTRUSION' | 'BREACH' | 'BOTH'>('BOTH');

  // AI Legal Gap Modal
  const [aiTargetItem, setAiTargetItem] = useState<ComplianceItem | null>(null);
  const [aiScenario, setAiScenario] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiReview, setAiReview] = useState<AiComplianceReviewResponse | null>(null);

  const summary = useMemo(() => {
    const applicable = workspace.complianceItems.filter((c) => c.status !== '해당없음');
    const compliant = applicable.filter((c) => c.status === '준수').length;
    const gaps = applicable.filter((c) => c.status === '미준수' || c.status === '보완필요').length;
    const rate = applicable.length > 0 ? Math.round((compliant / applicable.length) * 100) : 0;
    const aiShadowCount = workspace.shadowIts.filter(
      (s) => s.category === '생성형 AI' && (s.status === '미승인(탐지)' || s.status === '검토중')
    ).length;
    return { total: workspace.complianceItems.length, compliant, gaps, rate, aiShadowCount, applicable: applicable.length };
  }, [workspace.complianceItems, workspace.shadowIts]);

  const filteredItems = useMemo(() => {
    if (lawFilter === 'ALL') return workspace.complianceItems;
    return workspace.complianceItems.filter((c) => c.law === lawFilter);
  }, [workspace.complianceItems, lawFilter]);

  const kisa24 = useMemo(() => addHoursFormatted(detectedAtLocal, 24), [detectedAtLocal]);
  const pipc72 = useMemo(() => addHoursFormatted(detectedAtLocal, 72), [detectedAtLocal]);

  const runAiReview = async (item: ComplianceItem, note?: string) => {
    setAiTargetItem(item);
    setAiLoading(true);
    setAiError(null);
    setAiReview(null);
    try {
      const res = await onAiReviewItem(item.id, note);
      setAiReview(res);
    } catch (err) {
      setAiError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'AI 법규 진단에 실패했습니다.'
      );
    } finally {
      setAiLoading(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newReq.trim()) return;
    await onCreateItem({
      law: newLaw,
      article: newArticle.trim() || '내부 준수 요건',
      title: newTitle.trim(),
      deadlineOrCycle: newCycle.trim() || '상시 점검',
      requirement: newReq.trim(),
      penaltySummary: newPenalty.trim() || undefined,
    });
    setNewTitle('');
    setNewArticle('');
    setNewCycle('');
    setNewReq('');
    setNewPenalty('');
    setNewFormOpen(false);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-xl p-5 border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            개인정보보호법 · 정보통신망법(24h 침해신고) · AI 기본법(고영향·투명성) · ISMS-P 통합 대응
          </p>
          <h1 className="text-xl font-bold text-slate-900 mt-0.5">
            한국 보안·개인정보 법규 컴플라이언스 대응 허브
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setNewFormOpen((p) => !p)}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              법규·내규 의무 추가
            </button>
          )}
        </div>
      </div>

      {/* Top KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl p-5 border border-slate-200">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>법규 의무 준수율</span>
            <Scale className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-indigo-600 tabular-nums">
            {summary.applicable > 0 ? `${summary.rate}%` : '데이터 없음'}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.applicable > 0 ? `${summary.compliant}건 준수 / 총 ${summary.total}건` : '등록된 법규 평가가 없습니다.'}
          </div>
        </div>

        <div className="bg-white rounded-xl p-5 border border-amber-200">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>보완·미준수 법적 갭</span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-700 tabular-nums">
            {summary.gaps}건
          </div>
          <div className="mt-1 text-xs text-slate-500">
            과태료·과징금 리스크 우선 보완 대상
          </div>
        </div>

        <div className="bg-white rounded-xl p-5 border border-slate-200">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>법정 사고 신고 골든타임</span>
            <Clock className="w-4 h-4 text-rose-600" />
          </div>
          <div className="mt-2 text-lg font-bold text-slate-900 tabular-nums">
            침해 24h · 유출 72h
          </div>
          <div className="mt-1 text-xs text-slate-500">
            정보통신망법(KISA) · 개인정보보호법(PIPC)
          </div>
        </div>

        <div className="bg-white rounded-xl p-5 border border-slate-200">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>AI 기본법 · 비인가 AI 점검</span>
            <Bot className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {summary.aiShadowCount}건
          </div>
          <div className="mt-1 text-xs text-slate-500">
            미승인 생성형 AI 도구 탐지 연동 중
          </div>
        </div>
      </div>

      {/* Statutory Breach/Incident Deadline Calculator */}
      <div className="bg-white rounded-xl p-5 border border-slate-200 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <FileWarning className="w-4 h-4 text-rose-600" />
              침해사고(24h) · 개인정보 유출(72h) 법정 신고 시한 계산기 & 즉시 대응
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              보안 사고나 개인정보 유출 의심 정황을 인지한 시각을 입력하면 법정 신고 마감 시한을 자동 산출합니다.
            </p>
          </div>

          <button
            type="button"
            onClick={() =>
              void onEscalateToOps(
                `[긴급] 법정 신고 시한 추적 (${incidentScope === 'INTRUSION' ? '침해사고 24h' : incidentScope === 'BREACH' ? '개인정보 유출 72h' : '복합 사고 24h/72h'})`,
                `인지 시각: ${detectedAtLocal}\nKISA 24시간 마감: ${kisa24.deadlineText}\n개인정보위 72시간 마감: ${pipc72.deadlineText}\n초동 대응 및 로그 보존 착수 필요.`
              )
            }
            className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
          >
            운영현황 센터에 사고 즉시 접수
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                사고·유출 최초 인지 시각
              </label>
              <input
                type="datetime-local"
                value={detectedAtLocal}
                onChange={(e) => setDetectedAtLocal(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                사고 유형
              </label>
              <select
                value={incidentScope}
                onChange={(e) =>
                  setIncidentScope(e.target.value as 'INTRUSION' | 'BREACH' | 'BOTH')
                }
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
              >
                <option value="BOTH">해킹·침해사고 + 개인정보 유출 (복합)</option>
                <option value="INTRUSION">시스템 침해사고 (해킹·랜섬웨어·DDoS)</option>
                <option value="BREACH">개인정보 유출·분실·오발송</option>
              </select>
            </div>
          </div>

          <div
            className={`p-4 rounded-xl border ${
              incidentScope === 'BREACH'
                ? 'bg-slate-50 border-slate-200 opacity-60'
                : kisa24.overdue
                  ? 'bg-rose-50 border-rose-300'
                  : 'bg-amber-50/60 border-amber-200'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-bold text-slate-900">
              <span>정보통신망법 제48조의3 (24시간 이내)</span>
              <span className="text-rose-700">과기정통부 / KISA(118)</span>
            </div>
            <div className="mt-2 text-base font-bold text-slate-900 tabular-nums">
              마감: {kisa24.deadlineText}
            </div>
            <div
              className={`mt-1 text-xs font-semibold tabular-nums ${
                kisa24.overdue ? 'text-rose-700' : 'text-amber-800'
              }`}
            >
              {kisa24.remainingText}
            </div>
            <p className="mt-2 text-[11px] text-slate-600 leading-relaxed">
              최초 인지 후 24시간 내 사고 개요 신고, 이후 48시간 내 추가 조사자료 제출 및 원본 로그·메모리 덤프 보존 필수.
            </p>
          </div>

          <div
            className={`p-4 rounded-xl border ${
              incidentScope === 'INTRUSION'
                ? 'bg-slate-50 border-slate-200 opacity-60'
                : pipc72.overdue
                  ? 'bg-rose-50 border-rose-300'
                  : 'bg-indigo-50/50 border-indigo-200'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-bold text-slate-900">
              <span>개인정보보호법 제34조 (72시간 이내)</span>
              <span className="text-indigo-700">개인정보위 / KISA · 정보주체</span>
            </div>
            <div className="mt-2 text-base font-bold text-slate-900 tabular-nums">
              마감: {pipc72.deadlineText}
            </div>
            <div
              className={`mt-1 text-xs font-semibold tabular-nums ${
                pipc72.overdue ? 'text-rose-700' : 'text-indigo-700'
              }`}
            >
              {pipc72.remainingText}
            </div>
            <p className="mt-2 text-[11px] text-slate-600 leading-relaxed">
              1천명 이상·민감/고유식별정보·외부 해킹 유출 시 개인정보위 의무 신고 및 정보주체에게 유출 항목·시점·대응방법 통지.
            </p>
          </div>
        </div>
      </div>

      {/* Add Obligation Form */}
      {newFormOpen && isAdmin && (
        <form
          onSubmit={(e) => void handleCreateSubmit(e)}
          className="bg-white rounded-xl p-5 border border-indigo-200 space-y-3"
        >
          <div className="text-sm font-bold text-slate-900">신규 법규·규제 의무 등록</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">법령 분류</label>
              <select
                value={newLaw}
                onChange={(e) => setNewLaw(e.target.value as ComplianceLaw)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
              >
                <option value="개인정보보호법">개인정보보호법</option>
                <option value="정보통신망법">정보통신망법</option>
                <option value="AI 기본법">AI 기본법</option>
                <option value="ISMS-P · 기타">ISMS-P · 기타</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">관련 조항</label>
              <input
                type="text"
                value={newArticle}
                onChange={(e) => setNewArticle(e.target.value)}
                placeholder="예: 개인정보보호법 제28조의8"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                법정 기한 / 점검 주기
              </label>
              <input
                type="text"
                value={newCycle}
                onChange={(e) => setNewCycle(e.target.value)}
                placeholder="예: 국외 이전 전 사전 고지"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">의무 제목</label>
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="예: 국외 클라우드·AI API 개인정보 국외이전 고지 및 보호조치"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                세부 이행 요건
              </label>
              <textarea
                rows={2}
                value={newReq}
                onChange={(e) => setNewReq(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                위반 시 제재·리스크
              </label>
              <textarea
                rows={2}
                value={newPenalty}
                onChange={(e) => setNewPenalty(e.target.value)}
                placeholder="예: 국외이전 중지명령 및 과징금 대상"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setNewFormOpen(false)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
            >
              취소
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
            >
              의무 항목 등록
            </button>
          </div>
        </form>
      )}

      {/* Law Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {LAW_TABS.map((law) => (
          <button
            key={law}
            type="button"
            onClick={() => setLawFilter(law)}
            className={`px-3.5 py-2 rounded-lg border text-xs font-semibold whitespace-nowrap transition-colors ${
              lawFilter === law
                ? 'bg-slate-900 border-slate-900 text-white'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {law === 'ALL' ? `전체 법규 (${workspace.complianceItems.length})` : law}
          </button>
        ))}
      </div>

      {/* Compliance Items List */}
      <div className="space-y-3">
        {filteredItems.map((item) => {
          const draftEvidence =
            editingEvidence[item.id] !== undefined
              ? editingEvidence[item.id]
              : item.evidenceNote;
          const evidenceDirty =
            editingEvidence[item.id] !== undefined &&
            editingEvidence[item.id] !== item.evidenceNote;

          return (
            <div
              key={item.id}
              className="bg-white rounded-xl p-5 border border-slate-200 space-y-3"
            >
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-semibold text-indigo-700">{item.law}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{item.article}</span>
                    <span aria-hidden="true">·</span>
                    <span>{item.deadlineOrCycle}</span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">{item.title}</h3>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <StatusBadge label={item.status} tone={complianceTone(item.status)} />
                  <select
                    aria-label={`${item.title} 준수 상태`}
                    disabled={!isAdmin}
                    value={item.status}
                    onChange={(e) =>
                      void onUpdateItem(item.id, {
                        status: e.target.value as ComplianceStatus,
                      })
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-60"
                  >
                    <option value="준수">준수</option>
                    <option value="보완필요">보완필요</option>
                    <option value="미준수">미준수</option>
                    <option value="해당없음">해당없음</option>
                  </select>

                  <select
                    aria-label={`${item.title} 담당자`}
                    disabled={!isAdmin}
                    value={item.ownerId ?? ''}
                    onChange={(e) =>
                      void onUpdateItem(item.id, {
                        ownerId: e.target.value || null,
                      })
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 disabled:opacity-60"
                  >
                    <option value="">담당자 미지정</option>
                    {workspace.members
                      .filter((m) => m.status === '재직중')
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.dept})
                        </option>
                      ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => void runAiReview(item)}
                    className="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    AI 법규 적정성 진단
                  </button>
                </div>
              </div>

              <p className="text-xs text-slate-700 leading-relaxed">{item.requirement}</p>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs pt-1">
                <div className="p-3 rounded-lg bg-rose-50/60 border border-rose-100 text-rose-900">
                  <span className="font-semibold">미이행 시 법적 제재:</span> {item.penaltySummary}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    disabled={!isAdmin}
                    value={draftEvidence}
                    onChange={(e) =>
                      setEditingEvidence((prev) => ({
                        ...prev,
                        [item.id]: e.target.value,
                      }))
                    }
                    placeholder="증적 문서명 및 이행 메모..."
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-200 text-xs disabled:bg-slate-50"
                  />
                  {isAdmin && evidenceDirty && (
                    <button
                      type="button"
                      onClick={async () => {
                        await onUpdateItem(item.id, { evidenceNote: draftEvidence });
                        setEditingEvidence((prev) => {
                          const copy = { ...prev };
                          delete copy[item.id];
                          return copy;
                        });
                      }}
                      className="px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold whitespace-nowrap"
                    >
                      증적 저장
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1">
                <span>
                  연계 ISMS-P 통제:{' '}
                  <strong className="font-mono text-slate-700">
                    {item.mappedSoaCodes.length > 0 ? item.mappedSoaCodes.join(', ') : '-'}
                  </strong>
                </span>
                <span className="tabular-nums">최근 검토일: {item.lastReviewedAt}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* AI Legal Gap Assessment Modal */}
      {aiTargetItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-indigo-700">
                  {aiTargetItem.law} · {aiTargetItem.article}
                </div>
                <h2 className="text-base font-bold text-slate-900 mt-0.5">
                  AI 법규 적정성 및 Gap 진단
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAiTargetItem(null)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800"
              >
                닫기
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={aiScenario}
                  onChange={(e) => setAiScenario(e.target.value)}
                  placeholder="추가 상황 질의 (예: 당사 채용 AI 서류평가 도입 시 고영향 AI 해당 여부 및 고지문)"
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
                <button
                  type="button"
                  disabled={aiLoading}
                  onClick={() =>
                    void runAiReview(aiTargetItem, aiScenario.trim() || undefined)
                  }
                  className="px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold whitespace-nowrap"
                >
                  재분석
                </button>
              </div>

              {aiLoading && (
                <div className="p-6 text-center text-xs text-slate-500">
                  현재 워크스페이스의 자산·섀도우 IT·SoA 증적과 법규 요건을 대조 분석 중입니다...
                </div>
              )}

              {aiError && (
                <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {aiError}
                </div>
              )}

              {aiReview && (
                <div className="space-y-3 text-xs">
                  <div className="flex items-center justify-between text-[11px] text-indigo-700 font-medium">
                    <span className="flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      워크스페이스 실시간 데이터 기반 법규 검토
                    </span>
                    <span>AI 생성 분석 초안 (법무·담당자 검토 필요)</span>
                  </div>

                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="font-bold text-slate-900 mb-1">실무 Gap 분석</div>
                    <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">
                      {aiReview.gapAnalysis}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-lg bg-rose-50/70 border border-rose-200">
                    <div className="font-bold text-rose-900 mb-1">법정 시한 · 제재 리스크</div>
                    <p className="text-rose-900 leading-relaxed whitespace-pre-wrap">
                      {aiReview.statutoryDeadlinesAndPenalties}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-lg bg-indigo-50/50 border border-indigo-200">
                    <div className="font-bold text-indigo-900 mb-1.5">권고 보완 조치</div>
                    <ul className="space-y-1 list-disc list-inside text-slate-800">
                      {aiReview.remediationSteps.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg bg-white border border-slate-200">
                    <div className="font-bold text-slate-900 mb-1">
                      처리방침 · 고지문 · 내규 반영 초안
                    </div>
                    <pre className="text-[11px] text-slate-700 whitespace-pre-wrap font-sans leading-relaxed">
                      {aiReview.sampleClauseOrNotice}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
