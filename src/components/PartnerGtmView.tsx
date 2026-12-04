import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  Building2,
  Calculator,
  CheckCircle2,
  FlaskConical,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import type {
  AiPartnerCalibrationResponse,
  CoreSprintVerificationResult,
  DesignPartner,
  FinancialYearProjection,
  PartnerPilotStage,
  PartnerSegment,
  PricingTierId,
  WorkspaceSnapshot,
} from '../shared/types';
import type { NavTab } from './DashboardView';
import { StatusBadge } from './StatusBadge';

interface PartnerGtmViewProps {
  workspace: WorkspaceSnapshot;
  isAdmin: boolean;
  onNavigate: (tab: NavTab) => void;
  onVerifyCoreSprint: () => Promise<CoreSprintVerificationResult>;
  onCreatePartner: (payload: {
    companyName: string;
    segment: PartnerSegment;
    headcount: number;
    contactRole: string;
    stage: PartnerPilotStage;
    targetTier: PricingTierId;
    wtpMonthlyManwon: number;
    offboardingCasesTested: number;
    approvalBlocksTriggered: number;
    preventedLeakRisks: number;
    avgTimeSavedHours: number;
    valueValidationScore: 1 | 2 | 3 | 4 | 5;
    interviewSummary: string;
    keyObjectionOrRequest: string;
  }) => Promise<void>;
  onUpdatePartner: (
    id: string,
    payload: Partial<{
      stage: PartnerPilotStage;
      targetTier: PricingTierId;
      wtpMonthlyManwon: number;
      offboardingCasesTested: number;
      approvalBlocksTriggered: number;
      preventedLeakRisks: number;
      avgTimeSavedHours: number;
      valueValidationScore: 1 | 2 | 3 | 4 | 5;
      interviewSummary: string;
      keyObjectionOrRequest: string;
    }>
  ) => Promise<void>;
  onDeletePartner: (id: string) => Promise<void>;
  onUpdateBusinessPricing: (payload: {
    tiers: Array<{
      id: PricingTierId;
      calibratedPriceManwon: number;
      calibrationNote?: string;
    }>;
    calibrationSourceNote?: string;
  }) => Promise<void>;
  onUpdateBusinessFinancials: (payload: {
    monthlyChurnPct?: number;
    targetPilotConversionPct?: number;
    financialYears?: Array<{
      year: 1 | 2 | 3;
      customers: FinancialYearProjection['customers'];
      annualCostManwon: number;
    }>;
  }) => Promise<void>;
  onCalibrateFromPartners: (sourceNote?: string) => Promise<void>;
  onAiPartnerCalibration: () => Promise<AiPartnerCalibrationResponse>;
}

type HubSection = 'PARTNERS' | 'CORE_SPRINT' | 'FINANCE_C5_C9';

const SEGMENT_OPTIONS: PartnerSegment[] = [
  'IT·SaaS (30~100명)',
  '핀테크·스타트업 (100~300명)',
  '인증 컨설팅 파트너',
  '공공·금융 협력사',
];

const STAGE_OPTIONS: PartnerPilotStage[] = [
  '인터뷰대기',
  '파일럿진행',
  '가치검증완료',
  '유료전환확정',
];

const TIER_LABELS: Record<PricingTierId, string> = {
  starter: 'Starter',
  growth: 'Growth',
  business: 'Business',
  enterprise: 'Enterprise',
};

function formatEok(manwon: number): string {
  const eok = manwon / 10000;
  return `${eok >= 0 ? '' : '-'}${Math.abs(eok).toFixed(2)}억`;
}

export function PartnerGtmView({
  workspace,
  isAdmin,
  onNavigate,
  onVerifyCoreSprint,
  onCreatePartner,
  onUpdatePartner,
  onDeletePartner,
  onUpdateBusinessPricing,
  onUpdateBusinessFinancials,
  onCalibrateFromPartners,
  onAiPartnerCalibration,
}: PartnerGtmViewProps) {
  const [section, setSection] = useState<HubSection>('PARTNERS');
  const [showAddPartner, setShowAddPartner] = useState(false);
  const [editingPartnerId, setEditingPartnerId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Add partner form state
  const [newName, setNewName] = useState('');
  const [newSegment, setNewSegment] = useState<PartnerSegment>('IT·SaaS (30~100명)');
  const [newHeadcount, setNewHeadcount] = useState(65);
  const [newRole, setNewRole] = useState('');
  const [newStage, setNewStage] = useState<PartnerPilotStage>('파일럿진행');
  const [newTier, setNewTier] = useState<PricingTierId>('growth');
  const [newWtp, setNewWtp] = useState(50);
  const [newCases, setNewCases] = useState(3);
  const [newBlocks, setNewBlocks] = useState(1);
  const [newPrevented, setNewPrevented] = useState(2);
  const [newHoursSaved, setNewHoursSaved] = useState(3.5);
  const [newScore, setNewScore] = useState<1 | 2 | 3 | 4 | 5>(4);
  const [newSummary, setNewSummary] = useState('');
  const [newRequest, setNewRequest] = useState('');

  // Inline partner edit state
  const [editWtp, setEditWtp] = useState(0);
  const [editBlocks, setEditBlocks] = useState(0);
  const [editPrevented, setEditPrevented] = useState(0);
  const [editCases, setEditCases] = useState(0);
  const [editScore, setEditScore] = useState<1 | 2 | 3 | 4 | 5>(5);
  const [editSummary, setEditSummary] = useState('');
  const [editRequest, setEditRequest] = useState('');

  // C5/C9 editable drafts synced from workspace.businessPlan
  const [tierDrafts, setTierDrafts] = useState<
    Record<PricingTierId, { price: number; note: string }>
  >({
    starter: { price: 19, note: '' },
    growth: { price: 52, note: '' },
    business: { price: 133, note: '' },
    enterprise: { price: 320, note: '' },
  });
  const [yearDrafts, setYearDrafts] = useState<FinancialYearProjection[]>(
    workspace.businessPlan.financialYears
  );
  const [churnDraft, setChurnDraft] = useState(workspace.businessPlan.monthlyChurnPct);
  const [pilotConvDraft, setPilotConvDraft] = useState(
    workspace.businessPlan.targetPilotConversionPct
  );

  useEffect(() => {
    const map: Record<PricingTierId, { price: number; note: string }> = {
      starter: { price: 15, note: '' },
      growth: { price: 45, note: '' },
      business: { price: 120, note: '' },
      enterprise: { price: 300, note: '' },
    };
    for (const t of workspace.businessPlan.pricingTiers) {
      map[t.id] = { price: t.calibratedPriceManwon, note: t.calibrationNote };
    }
    setTierDrafts(map);
    setYearDrafts(workspace.businessPlan.financialYears);
    setChurnDraft(workspace.businessPlan.monthlyChurnPct);
    setPilotConvDraft(workspace.businessPlan.targetPilotConversionPct);
  }, [workspace.businessPlan]);

  // Core A5-A7 verification & AI states
  const [sprintResult, setSprintResult] = useState<CoreSprintVerificationResult | null>(null);
  const [verifyingCore, setVerifyingCore] = useState(false);
  const [aiAnalysis, setAiAnalysis] = useState<AiPartnerCalibrationResponse | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const summary = useMemo(() => {
    const partners = workspace.designPartners;
    const validatedOrPaid = partners.filter(
      (p) => p.stage === '가치검증완료' || p.stage === '유료전환확정'
    ).length;
    const paidConfirmed = partners.filter((p) => p.stage === '유료전환확정').length;
    const pilotActiveOrDone = partners.filter((p) => p.stage !== '인터뷰대기').length;
    const totalCases = partners.reduce((acc, p) => acc + p.offboardingCasesTested, 0);
    const totalBlocks = partners.reduce((acc, p) => acc + p.approvalBlocksTriggered, 0);
    const totalPrevented = partners.reduce((acc, p) => acc + p.preventedLeakRisks, 0);
    const avgScore =
      partners.length > 0
        ? (
            partners.reduce((acc, p) => acc + p.valueValidationScore, 0) / partners.length
          ).toFixed(1)
        : '0.0';
    const avgHours =
      partners.length > 0
        ? (
            partners.reduce((acc, p) => acc + p.avgTimeSavedHours, 0) / partners.length
          ).toFixed(1)
        : '0.0';
    const conversionPct =
      pilotActiveOrDone > 0 ? Math.round((paidConfirmed / pilotActiveOrDone) * 100) : 0;
    const y1 = workspace.businessPlan.financialYears.find((y) => y.year === 1);
    const y3 = workspace.businessPlan.financialYears.find((y) => y.year === 3);
    const liveOffboardingBlocks = workspace.offboardings.reduce(
      (acc, o) => acc + (o.blockedAttempts ?? 0),
      0
    );

    return {
      totalPartners: partners.length,
      validatedOrPaid,
      paidConfirmed,
      conversionPct,
      totalCases,
      totalBlocks,
      totalPrevented,
      avgScore,
      avgHours,
      y1,
      y3,
      liveOffboardingBlocks,
    };
  }, [workspace.designPartners, workspace.businessPlan.financialYears, workspace.offboardings]);

  const handleOpenEdit = (p: DesignPartner) => {
    setEditingPartnerId(p.id);
    setEditWtp(p.wtpMonthlyManwon);
    setEditBlocks(p.approvalBlocksTriggered);
    setEditPrevented(p.preventedLeakRisks);
    setEditCases(p.offboardingCasesTested);
    setEditScore(p.valueValidationScore);
    setEditSummary(p.interviewSummary);
    setEditRequest(p.keyObjectionOrRequest);
  };

  const handleAddPartnerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onCreatePartner({
      companyName: newName,
      segment: newSegment,
      headcount: newHeadcount,
      contactRole: newRole,
      stage: newStage,
      targetTier: newTier,
      wtpMonthlyManwon: newWtp,
      offboardingCasesTested: newCases,
      approvalBlocksTriggered: newBlocks,
      preventedLeakRisks: newPrevented,
      avgTimeSavedHours: newHoursSaved,
      valueValidationScore: newScore,
      interviewSummary: newSummary,
      keyObjectionOrRequest: newRequest,
    });
    setNewName('');
    setNewRole('');
    setNewSummary('');
    setNewRequest('');
    setShowAddPartner(false);
  };

  const handleRunVerifyCore = async () => {
    setVerifyingCore(true);
    try {
      const res = await onVerifyCoreSprint();
      setSprintResult(res);
    } finally {
      setVerifyingCore(false);
    }
  };

  const handleRunAiCalibration = async () => {
    setAiLoading(true);
    try {
      const res = await onAiPartnerCalibration();
      setAiAnalysis(res);
    } finally {
      setAiLoading(false);
    }
  };

  const handleApplyAiPrices = async () => {
    if (!aiAnalysis) return;
    const tiersPayload = workspace.businessPlan.pricingTiers.map((t) => {
      const aiTier = aiAnalysis.suggestedPricingAdjustments.find((s) => s.tierId === t.id);
      return {
        id: t.id,
        calibratedPriceManwon: aiTier ? aiTier.recommendedManwon : t.calibratedPriceManwon,
        calibrationNote: aiTier ? `AI 인터뷰 분석 반영: ${aiTier.rationale}` : t.calibrationNote,
      };
    });
    await onUpdateBusinessPricing({
      tiers: tiersPayload,
      calibrationSourceNote: 'Gemini AI 파트너 인터뷰 정량/정성 분석 기반 C5·C9 교정',
    });
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            설계 파트너 검증 · MVP 코어(A5~A7) · C5/C9 사업화
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            파일럿 고객의 &ldquo;퇴직 승인 차단&rdquo; 가치 검증, 핵심 보안 엔진(A5~A7) 실증, 그리고 인터뷰 기반 요금제(C5)·재무표(C9) 교정을 통합 관리합니다.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={aiLoading}
            onClick={() => void handleRunAiCalibration()}
            className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {aiLoading ? 'AI 인터뷰 분석 중...' : 'AI 인터뷰·가격 교정 분석'}
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => void onCalibrateFromPartners()}
              className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              인터뷰 평균으로 C5·C9 자동 교정
            </button>
          )}
        </div>
      </div>

      {/* Top KPI Strip (4 items) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
        <div className="bg-white rounded-xl p-4 border border-slate-200">
          <div className="text-xs font-medium text-slate-500">설계 파트너 검증 현황</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            {summary.validatedOrPaid} / {summary.totalPartners}곳
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            유료 전환 확정 {summary.paidConfirmed}곳 · 실전환율 {summary.conversionPct}% (목표{' '}
            {workspace.businessPlan.targetPilotConversionPct}%)
          </div>
        </div>

        <div className="bg-white rounded-xl p-4 border border-slate-200">
          <div className="text-xs font-medium text-slate-500">퇴직 승인 차단 가치 실증</div>
          <div className="text-2xl font-bold text-indigo-600 mt-1">
            {summary.totalBlocks}회 차단 · {summary.totalPrevented}건 예방
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            만족도 {summary.avgScore}/5.0점 · 건당 {summary.avgHours}h 단축 (내부 실증{' '}
            {summary.liveOffboardingBlocks}회)
          </div>
        </div>

        <div className="bg-white rounded-xl p-4 border border-slate-200">
          <div className="text-xs font-medium text-slate-500">1년차 교정 ARR (C9)</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            {formatEok(summary.y1?.calibratedArrManwon ?? 0)}원
          </div>
          <div className="text-[11px] text-emerald-700 font-medium mt-1">
            기존 가정 {formatEok(summary.y1?.baselineArrManwon ?? 0)}원 대비{' '}
            {(summary.y1?.calibratedArrManwon ?? 0) >= (summary.y1?.baselineArrManwon ?? 0)
              ? '+'
              : ''}
            {formatEok(
              (summary.y1?.calibratedArrManwon ?? 0) - (summary.y1?.baselineArrManwon ?? 0)
            )}
          </div>
        </div>

        <div className="bg-white rounded-xl p-4 border border-slate-200">
          <div className="text-xs font-medium text-slate-500">3년차 교정 ARR / 영업손익</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">
            {formatEok(summary.y3?.calibratedArrManwon ?? 0)}원
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            예상 영업손익 {formatEok(summary.y3?.calibratedNetProfitManwon ?? 0)}원 · 월 이탈률{' '}
            {workspace.businessPlan.monthlyChurnPct}%
          </div>
        </div>
      </div>

      {/* Optional AI Calibration Result Panel */}
      {aiAnalysis && (
        <div className="bg-white rounded-xl border border-indigo-200 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-600" />
              <h2 className="text-sm font-bold text-slate-900">
                AI 설계 파트너 인터뷰 & 가격 교정 어드바이저 결과
              </h2>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={() => void handleApplyAiPrices()}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
              >
                AI 제안 단가를 C5·C9에 반영
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
              <div className="font-semibold text-slate-900">핵심 요약</div>
              <p className="text-slate-700 leading-relaxed">{aiAnalysis.executiveTakeaway}</p>
            </div>
            <div className="p-3.5 rounded-lg bg-indigo-50/70 border border-indigo-200 space-y-1.5">
              <div className="font-semibold text-indigo-950">퇴직 승인 차단 가치 입증</div>
              <p className="text-indigo-900 leading-relaxed">
                {aiAnalysis.offboardingValueProofSummary}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 tabular-nums">
            {aiAnalysis.suggestedPricingAdjustments.map((adj) => (
              <div
                key={adj.tierId}
                className="p-3 rounded-lg border border-slate-200 bg-white space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">
                    {TIER_LABELS[adj.tierId]}
                  </span>
                  <span className="text-sm font-bold text-indigo-600">
                    월 {adj.recommendedManwon}만 원
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">{adj.rationale}</p>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-slate-100">
            <div className="text-xs font-semibold text-slate-700 mb-1.5">
              다음 스프린트 최우선 실행 과제
            </div>
            <ul className="space-y-1 text-xs text-slate-600">
              {aiAnalysis.nextSprintPriorities.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="font-mono text-indigo-600 font-bold">{idx + 1}.</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3">
        {[
          {
            id: 'PARTNERS' as HubSection,
            label: `1. 설계 파트너 검증 보드 (${workspace.designPartners.length}곳)`,
            icon: Building2,
          },
          {
            id: 'CORE_SPRINT' as HubSection,
            label: '2. MVP A5~A7 코어 검증',
            icon: FlaskConical,
          },
          {
            id: 'FINANCE_C5_C9' as HubSection,
            label: '3. C5 가격 교정 & C9 재무표',
            icon: Calculator,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* SECTION 1: Design Partners Validation Board */}
      {section === 'PARTNERS' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="text-xs text-slate-600">
              각 파트너의 퇴직 승인 차단 테스트 건수, 누락 예방 실증, 지불의향(WTP) 인터뷰 결과를 기록·수정합니다.
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowAddPartner((p) => !p)}
                className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto"
              >
                <Plus className="w-3.5 h-3.5" />
                설계 파트너 추가
              </button>
            )}
          </div>

          {showAddPartner && isAdmin && (
            <form
              onSubmit={(e) => void handleAddPartnerSubmit(e)}
              className="bg-white rounded-xl border border-indigo-200 p-5 space-y-3"
            >
              <div className="text-sm font-bold text-slate-900">신규 설계 파트너 인터뷰 등록</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="기업명 (예: 알파페이먼츠)"
                  className="px-3 py-2 rounded-lg border border-slate-200 text-xs"
                />
                <select
                  value={newSegment}
                  onChange={(e) => setNewSegment(e.target.value as PartnerSegment)}
                  className="px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                >
                  {SEGMENT_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value)}
                  placeholder="담당자 직책 (예: CISO / 보안팀장)"
                  className="px-3 py-2 rounded-lg border border-slate-200 text-xs"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-500 block">임직원 수</span>
                  <input
                    type="number"
                    min={1}
                    value={newHeadcount}
                    onChange={(e) => setNewHeadcount(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-500 block">파일럿 단계</span>
                  <select
                    value={newStage}
                    onChange={(e) => setNewStage(e.target.value as PartnerPilotStage)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white"
                  >
                    {STAGE_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-500 block">목표 요금제</span>
                  <select
                    value={newTier}
                    onChange={(e) => setNewTier(e.target.value as PricingTierId)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white"
                  >
                    {(['starter', 'growth', 'business', 'enterprise'] as PricingTierId[]).map(
                      (t) => (
                        <option key={t} value={t}>
                          {TIER_LABELS[t]}
                        </option>
                      )
                    )}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-500 block">지불의향(만원)</span>
                  <input
                    type="number"
                    min={0}
                    value={newWtp}
                    onChange={(e) => setNewWtp(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-500 block">테스트 퇴직건</span>
                  <input
                    type="number"
                    min={0}
                    value={newCases}
                    onChange={(e) => setNewCases(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-500 block">승인 차단(회)</span>
                  <input
                    type="number"
                    min={0}
                    value={newBlocks}
                    onChange={(e) => setNewBlocks(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-500 block">가치점수(1~5)</span>
                  <select
                    value={newScore}
                    onChange={(e) =>
                      setNewScore(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)
                    }
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white tabular-nums"
                  >
                    {[5, 4, 3, 2, 1].map((s) => (
                      <option key={s} value={s}>
                        {s}점
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={newSummary}
                  onChange={(e) => setNewSummary(e.target.value)}
                  placeholder="인터뷰 핵심 피드백 (예: 미회수 키 차단 실증 효과)"
                  className="px-3 py-2 rounded-lg border border-slate-200 text-xs"
                />
                <input
                  type="text"
                  value={newRequest}
                  onChange={(e) => setNewRequest(e.target.value)}
                  placeholder="주요 요청사항 / 도입 조건"
                  className="px-3 py-2 rounded-lg border border-slate-200 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddPartner(false)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-600"
                >
                  취소
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
                >
                  파트너 등록
                </button>
              </div>
            </form>
          )}

          {/* Partner Cards */}
          <div className="space-y-3">
            {workspace.designPartners.map((p) => {
              const stageTone =
                p.stage === '유료전환확정'
                  ? 'success'
                  : p.stage === '가치검증완료'
                    ? 'info'
                    : p.stage === '파일럿진행'
                      ? 'warning'
                      : 'neutral';
              const wtpDiff = p.wtpMonthlyManwon - p.baselineTierPriceManwon;
              const isEditing = editingPartnerId === p.id;

              return (
                <div
                  key={p.id}
                  className="bg-white rounded-xl border border-slate-200 p-5 space-y-3"
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                          {p.id}
                        </span>
                        <h3 className="text-sm font-bold text-slate-900">{p.companyName}</h3>
                        <StatusBadge label={p.stage} tone={stageTone} />
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {p.segment} · {p.headcount}명 · {p.contactRole} · 최근 인터뷰{' '}
                        {p.lastInterviewAt}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0 tabular-nums">
                      {isAdmin && (
                        <select
                          aria-label={`${p.companyName} 파일럿 단계`}
                          value={p.stage}
                          onChange={(e) =>
                            void onUpdatePartner(p.id, {
                              stage: e.target.value as PartnerPilotStage,
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
                        >
                          {STAGE_OPTIONS.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() =>
                            isEditing ? setEditingPartnerId(null) : handleOpenEdit(p)
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1 whitespace-nowrap"
                        >
                          <Pencil className="w-3 h-3" />
                          {isEditing ? '닫기' : '인터뷰 수정'}
                        </button>
                      )}
                      {isAdmin &&
                        workspace.designPartners.length > 1 &&
                        (confirmDeleteId === p.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                void onDeletePartner(p.id);
                                setConfirmDeleteId(null);
                              }}
                              className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold"
                            >
                              삭제
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded border border-slate-200 text-[11px] text-slate-600"
                            >
                              취소
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(p.id)}
                            aria-label={`${p.companyName} 삭제`}
                            className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ))}
                    </div>
                  </div>

                  {/* Quantitative Value Proof Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-slate-100 text-xs tabular-nums">
                    <div>
                      <span className="text-[11px] text-slate-500 block">목표 티어 / 지불의향</span>
                      <span className="font-bold text-slate-900">
                        {TIER_LABELS[p.targetTier]} · 월 {p.wtpMonthlyManwon}만 원
                      </span>
                      <span
                        className={`text-[11px] ml-1.5 font-semibold ${
                          wtpDiff >= 0 ? 'text-emerald-700' : 'text-rose-600'
                        }`}
                      >
                        ({wtpDiff >= 0 ? `+${wtpDiff}` : wtpDiff})
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">퇴직 테스트 / 승인 차단</span>
                      <span className="font-bold text-indigo-700">
                        {p.offboardingCasesTested}건 중 {p.approvalBlocksTriggered}회 차단
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">사전 예방 누락 위험</span>
                      <span className="font-bold text-slate-900">{p.preventedLeakRisks}건</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">건당 절감 공수</span>
                      <span className="font-bold text-slate-900">{p.avgTimeSavedHours}시간</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">승인 차단 가치 점수</span>
                      <span className="font-bold text-slate-900 inline-flex items-center gap-1">
                        <Award className="w-3.5 h-3.5 text-amber-500" />
                        {p.valueValidationScore} / 5점
                      </span>
                    </div>
                  </div>

                  {!isEditing ? (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs pt-1">
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 text-slate-700 leading-relaxed">
                        <span className="font-semibold text-slate-900">인터뷰 검증 결과: </span>
                        {p.interviewSummary}
                      </div>
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 text-slate-700 leading-relaxed">
                        <span className="font-semibold text-slate-900">요구사항 · 도입 조건: </span>
                        {p.keyObjectionOrRequest || '특이사항 없음'}
                      </div>
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl bg-indigo-50/50 border border-indigo-200 space-y-3 text-xs">
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 tabular-nums">
                        <label className="space-y-1">
                          <span className="text-[11px] text-slate-600 block">지불의향(만원/월)</span>
                          <input
                            type="number"
                            min={0}
                            value={editWtp}
                            onChange={(e) => setEditWtp(Number(e.target.value))}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[11px] text-slate-600 block">테스트 퇴직건</span>
                          <input
                            type="number"
                            min={0}
                            value={editCases}
                            onChange={(e) => setEditCases(Number(e.target.value))}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[11px] text-slate-600 block">승인 차단(회)</span>
                          <input
                            type="number"
                            min={0}
                            value={editBlocks}
                            onChange={(e) => setEditBlocks(Number(e.target.value))}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[11px] text-slate-600 block">누락 예방(건)</span>
                          <input
                            type="number"
                            min={0}
                            value={editPrevented}
                            onChange={(e) => setEditPrevented(Number(e.target.value))}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[11px] text-slate-600 block">가치 점수</span>
                          <select
                            value={editScore}
                            onChange={(e) =>
                              setEditScore(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)
                            }
                            className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white"
                          >
                            {[5, 4, 3, 2, 1].map((s) => (
                              <option key={s} value={s}>
                                {s}점
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <textarea
                        rows={2}
                        value={editSummary}
                        onChange={(e) => setEditSummary(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs"
                        placeholder="인터뷰 요약"
                      />
                      <input
                        type="text"
                        value={editRequest}
                        onChange={(e) => setEditRequest(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs"
                        placeholder="주요 요구사항"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingPartnerId(null)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600"
                        >
                          취소
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void onUpdatePartner(p.id, {
                              wtpMonthlyManwon: editWtp,
                              offboardingCasesTested: editCases,
                              approvalBlocksTriggered: editBlocks,
                              preventedLeakRisks: editPrevented,
                              valueValidationScore: editScore,
                              interviewSummary: editSummary,
                              keyObjectionOrRequest: editRequest,
                            }).then(() => setEditingPartnerId(null));
                          }}
                          className="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white font-semibold"
                        >
                          저장
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION 2: MVP A5~A7 Core Verification */}
      {section === 'CORE_SPRINT' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-slate-900">
                본 문서 A5~A7 MVP 첫 스프린트 핵심 엔진 실시간 검증
              </h2>
              <p className="text-xs text-slate-500">
                위험 산식 설정화(A5), SHA-256 감사 로그 위변조 탐지 체인(A6), 퇴직 최종 승인 서버 차단·직무분리 검증(A7)을 실제 서버 DB와 함께 즉시 테스트합니다.
              </p>
            </div>
            <button
              type="button"
              disabled={verifyingCore}
              onClick={() => void handleRunVerifyCore()}
              className="px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <FlaskConical className="w-4 h-4" />
              {verifyingCore ? '실시간 검증 실행 중...' : 'A5~A7 핵심 로직 실시간 검증 실행'}
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {[
              {
                id: 'A5' as const,
                title: 'A5 · 위험 산식 설정화',
                tab: 'risk' as NavTab,
                btnLabel: '위험분석 설정 열기',
                metric: `DoA ${workspace.tenant.doaThreshold}점 · 기본위협 ${workspace.tenant.defaultThreat} · 고취약점 ${workspace.tenant.highVulnCount}건`,
                desc: '자산가치 × 위협 × 취약성 산식 파라미터를 테넌트별로 설정하고 취약점 조치 시 점수가 즉시 재계산됩니다.',
              },
              {
                id: 'A6' as const,
                title: 'A6 · SHA-256 해시 체인',
                tab: 'audit' as NavTab,
                btnLabel: '감사 로그 체인 열기',
                metric: `${workspace.auditVerification.totalRows}건 체인 ${workspace.auditVerification.ok ? '무결성 정상' : '불일치'}`,
                desc: '각 감사 행이 이전 행의 SHA-256 해시를 포함해 연쇄 서명되며, 1글자 변조 시 즉시 탐지됩니다.',
              },
              {
                id: 'A7' as const,
                title: 'A7 · 퇴직 승인 서버 검증',
                tab: 'offboarding' as NavTab,
                btnLabel: '퇴직 통제 화면 열기',
                metric: `누적 서버 차단 ${summary.liveOffboardingBlocks}회 · 직무분리 ${workspace.tenant.allowOwnerSelfApprove ? '완화' : '엄격'}`,
                desc: '미완료 통제 시 HTTP 422 APPROVAL_BLOCKED를 반환하고 차단 이력을 감사 체인에 영구 기록합니다.',
              },
            ].map((card) => {
              const check = sprintResult?.checks.find((c) => c.id === card.id);
              return (
                <div
                  key={card.id}
                  className="bg-white rounded-xl border border-slate-200 p-5 flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">{card.title}</span>
                      {check ? (
                        <StatusBadge
                          label={check.passed ? '검증 통과' : '실패'}
                          tone={check.passed ? 'success' : 'danger'}
                        />
                      ) : (
                        <StatusBadge label="실행 대기" tone="neutral" showIcon={false} />
                      )}
                    </div>
                    <div className="text-xs font-semibold text-indigo-700 tabular-nums">
                      {card.metric}
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{card.desc}</p>

                    {check && (
                      <div className="pt-2 border-t border-slate-100 space-y-1.5">
                        <div className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {check.summary}
                        </div>
                        <ul className="space-y-1 text-[11px] text-slate-600 tabular-nums">
                          {check.details.map((d, i) => (
                            <li key={i}>• {d}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigate(card.tab)}
                    className="w-full py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <span>{card.btnLabel}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION 3: C5 Pricing Calibration & C9 Financial Projections */}
      {section === 'FINANCE_C5_C9' && (
        <div className="space-y-5">
          {/* C5 Pricing Table */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  C5 요금제 가정 비교 및 인터뷰 교정 (월 과금, 만 원)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  최근 교정: {workspace.businessPlan.lastCalibratedAt.slice(0, 10)} ·{' '}
                  {workspace.businessPlan.calibrationSourceNote}
                </p>
              </div>
              {isAdmin && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void onCalibrateFromPartners()}
                    className="px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    파트너 WTP 평균 자동 교정
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateBusinessPricing({
                        tiers: workspace.businessPlan.pricingTiers.map((t) => ({
                          id: t.id,
                          calibratedPriceManwon: tierDrafts[t.id].price,
                          calibrationNote: tierDrafts[t.id].note,
                        })),
                        calibrationSourceNote: '관리자 수동 단가 교정 저장',
                      })
                    }
                    className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    C5 교정 단가 저장
                  </button>
                </div>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[720px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[12px] font-semibold text-slate-600">
                    <th className="py-3 px-4">티어</th>
                    <th className="py-3 px-3">조직 규모 · 자산 한도</th>
                    <th className="py-3 px-3">주요 구매자</th>
                    <th className="py-3 px-3 text-right">기존 가정(C5)</th>
                    <th className="py-3 px-3 text-right">교정 단가 (만원/월)</th>
                    <th className="py-3 px-3 text-right">변동폭</th>
                    <th className="py-3 px-4">인터뷰 교정 근거</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
                  {workspace.businessPlan.pricingTiers.map((tier) => {
                    const draft = tierDrafts[tier.id] ?? {
                      price: tier.calibratedPriceManwon,
                      note: tier.calibrationNote,
                    };
                    const diffPct = Math.round(
                      ((draft.price - tier.baselinePriceManwon) /
                        Math.max(1, tier.baselinePriceManwon)) *
                        100
                    );
                    return (
                      <tr key={tier.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-bold text-slate-900">{tier.name}</td>
                        <td className="py-3 px-3 text-slate-600">
                          <div>{tier.headcountRange}</div>
                          <div className="text-[11px] text-slate-400">{tier.assetLimitLabel}</div>
                        </td>
                        <td className="py-3 px-3 text-slate-600">{tier.targetBuyer}</td>
                        <td className="py-3 px-3 text-right text-slate-500">
                          {tier.baselinePriceManwon.toLocaleString()}만 원
                        </td>
                        <td className="py-3 px-3 text-right">
                          {isAdmin ? (
                            <input
                              type="number"
                              min={1}
                              max={5000}
                              aria-label={`${tier.name} 교정 월 단가`}
                              value={draft.price}
                              onChange={(e) =>
                                setTierDrafts((prev) => ({
                                  ...prev,
                                  [tier.id]: {
                                    ...prev[tier.id],
                                    price: Number(e.target.value),
                                  },
                                }))
                              }
                              className="w-24 px-2.5 py-1 rounded-md border border-slate-200 text-right font-bold text-indigo-700 bg-white"
                            />
                          ) : (
                            <span className="font-bold text-indigo-700">
                              {tier.calibratedPriceManwon.toLocaleString()}만 원
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold">
                          <span className={diffPct >= 0 ? 'text-emerald-700' : 'text-rose-600'}>
                            {diffPct >= 0 ? `+${diffPct}%` : `${diffPct}%`}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          {isAdmin ? (
                            <input
                              type="text"
                              value={draft.note}
                              onChange={(e) =>
                                setTierDrafts((prev) => ({
                                  ...prev,
                                  [tier.id]: {
                                    ...prev[tier.id],
                                    note: e.target.value,
                                  },
                                }))
                              }
                              className="w-full min-w-[220px] px-2.5 py-1 rounded-md border border-slate-200 text-xs text-slate-700"
                            />
                          ) : (
                            <span className="text-slate-600">{tier.calibrationNote}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* C9 Financial Table & Churn Sensitivity */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4 text-emerald-600" />
                  C9 3개년 재무 시뮬레이션 (교정 단가 · 고객 믹스 · 월 이탈률 민감도 반영)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  연도별 유료 고객 수, 연간 비용, 목표 월 이탈률을 조정해 손익분기점과 ARR 변화를 검증할 수 있습니다.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 tabular-nums">
                <label className="flex items-center gap-1.5 text-xs">
                  <span className="text-slate-600 font-medium">월 이탈률(%)</span>
                  <input
                    type="number"
                    step={0.5}
                    min={0}
                    max={25}
                    disabled={!isAdmin}
                    value={churnDraft}
                    onChange={(e) => setChurnDraft(Number(e.target.value))}
                    className="w-16 px-2 py-1 rounded-md border border-slate-200 text-right font-semibold bg-white"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-xs">
                  <span className="text-slate-600 font-medium">파일럿 전환 목표(%)</span>
                  <input
                    type="number"
                    min={5}
                    max={100}
                    disabled={!isAdmin}
                    value={pilotConvDraft}
                    onChange={(e) => setPilotConvDraft(Number(e.target.value))}
                    className="w-16 px-2 py-1 rounded-md border border-slate-200 text-right font-semibold bg-white"
                  />
                </label>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateBusinessFinancials({
                        monthlyChurnPct: churnDraft,
                        targetPilotConversionPct: pilotConvDraft,
                        financialYears: yearDrafts.map((fy) => ({
                          year: fy.year,
                          customers: fy.customers,
                          annualCostManwon: fy.annualCostManwon,
                        })),
                      })
                    }
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    C9 재무 가정 저장
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[720px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[12px] font-semibold text-slate-600">
                    <th className="py-3 px-4">구분</th>
                    <th className="py-3 px-3 text-center">S / G / B / E 고객 수</th>
                    <th className="py-3 px-3 text-right">총 유료</th>
                    <th className="py-3 px-3 text-right">기존 ARR (C9)</th>
                    <th className="py-3 px-3 text-right">교정 MRR</th>
                    <th className="py-3 px-3 text-right">교정 ARR</th>
                    <th className="py-3 px-3 text-right">연간 비용(만원)</th>
                    <th className="py-3 px-4 text-right">영업손익 / 구간</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
                  {yearDrafts.map((fy, idx) => {
                    const totalCustomers =
                      fy.customers.starter +
                      fy.customers.growth +
                      fy.customers.business +
                      fy.customers.enterprise;
                    const arrDelta = fy.calibratedArrManwon - fy.baselineArrManwon;
                    const liveFy =
                      workspace.businessPlan.financialYears.find((y) => y.year === fy.year) ?? fy;
                    const netProfit = liveFy.calibratedNetProfitManwon;

                    const updateCust = (key: PricingTierId, val: number) => {
                      setYearDrafts((prev) =>
                        prev.map((row, i) =>
                          i === idx
                            ? {
                                ...row,
                                customers: { ...row.customers, [key]: Math.max(0, val) },
                              }
                            : row
                        )
                      );
                    };

                    return (
                      <tr key={fy.year} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-bold text-slate-900">{fy.label}</td>
                        <td className="py-3 px-3">
                          <div className="flex items-center justify-center gap-1">
                            {(['starter', 'growth', 'business', 'enterprise'] as PricingTierId[]).map(
                              (tKey) => (
                                <input
                                  key={tKey}
                                  type="number"
                                  min={0}
                                  disabled={!isAdmin}
                                  aria-label={`${fy.label} ${tKey} 고객 수`}
                                  value={fy.customers[tKey]}
                                  onChange={(e) => updateCust(tKey, Number(e.target.value))}
                                  className="w-12 px-1.5 py-1 rounded border border-slate-200 text-center text-xs bg-white"
                                />
                              )
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-semibold text-slate-800">
                          {totalCustomers}곳
                        </td>
                        <td className="py-3 px-3 text-right text-slate-500">
                          {liveFy.baselineArrManwon.toLocaleString()}만 원
                        </td>
                        <td className="py-3 px-3 text-right font-semibold text-slate-900">
                          {liveFy.calibratedMrrManwon.toLocaleString()}만 원
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className="font-bold text-indigo-700">
                            {liveFy.calibratedArrManwon.toLocaleString()}만 원
                          </div>
                          <div className="text-[11px] text-emerald-700">
                            ({arrDelta >= 0 ? `+${arrDelta.toLocaleString()}` : arrDelta.toLocaleString()}만)
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right">
                          <input
                            type="number"
                            min={0}
                            step={1000}
                            disabled={!isAdmin}
                            aria-label={`${fy.label} 연간 비용`}
                            value={fy.annualCostManwon}
                            onChange={(e) =>
                              setYearDrafts((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? { ...row, annualCostManwon: Math.max(0, Number(e.target.value)) }
                                    : row
                                )
                              )
                            }
                            className="w-24 px-2 py-1 rounded border border-slate-200 text-right bg-white"
                          />
                        </td>
                        <td className="py-3 px-4 text-right">
                          <span
                            className={`font-bold ${
                              netProfit >= 0 ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {netProfit >= 0 ? '+' : ''}
                            {formatEok(netProfit)}원
                          </span>
                          <div className="text-[11px] text-slate-500">
                            {netProfit >= 0
                              ? '흑자 전환'
                              : Math.abs(netProfit) <= 10000
                                ? '손익분기 근접'
                                : '투자 구간'}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                단위: 만 원 / 억 원 (기준 이탈률 2.5% 대비 월 이탈률 변화에 따른 ARR 민감도 자동 반영)
              </span>
              <span className="inline-flex items-center gap-1">
                <Lock className="w-3 h-3 text-slate-400" />
                모든 가격·재무 교정 내역은 SHA-256 감사 로그에 기록됩니다.
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
