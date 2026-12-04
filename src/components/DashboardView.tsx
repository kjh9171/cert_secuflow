import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bug,
  ChevronRight,
  ClipboardCheck,
  Download,
  EyeOff,
  FileSpreadsheet,
  Layers,
  Link2,
  Plus,
  Printer,
  Scale,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserMinus,
  Zap,
} from 'lucide-react';
import {
  PERIOD_LABELS,
  calculateAssetRisk,
  calculateSelfCheckStats,
  computeDdayInfo,
  isDateInPeriod,
} from '../shared/risk';
import type { Asset, PeriodPreset, WorkspaceSnapshot } from '../shared/types';
import { StatusBadge } from './StatusBadge';
import { OnboardingChecklist } from './OnboardingChecklist';

// 지표 표시 헬퍼: 측정 대상이 없으면 "데이터 없음"을 반환해 가짜 100%를 만들지 않게 함(U-01).
export function formatRate(done: number, total: number): string {
  // 전체 건수가 0이면 계산 자체가 의미 없으므로 가짜 100%를 만들지 않고 안내 문구를 반환함
  if (total <= 0) return '데이터 없음';
  // 정상 데이터면 반올림한 백분율 문자열을 반환함
  return `${Math.round((done / total) * 100)}%`;
}

export type NavTab =
  | 'organization'
  | 'checklists'
  | 'approvals'
  | 'lifecycle'
  | 'reports'
  | 'dashboard'
  | 'ops'
  | 'compliance'
  | 'offboarding'
  | 'assets'
  | 'shadowit'
  | 'vuln'
  | 'risk'
  | 'soa'
  | 'selfcheck'
  | 'checklistAdmin'
  | 'stats'
  | 'print'
  | 'audit'
  | 'members'
  | 'partners';

interface DashboardViewProps {
  workspace: WorkspaceSnapshot;
  periodFilter: PeriodPreset;
  onNavigate: (tab: NavTab) => void;
  onOpenNewAsset: () => void;
  onOpenCopilot?: () => void;
  onOpenOffboardingDrawer: (offId: string) => void;
  onQuickCompleteTask: (offId: string, taskId: string) => Promise<void>;
  onQuickCloseVuln: (vulnId: string) => Promise<void>;
  onQuickBlockShadowIt: (shadowId: string) => Promise<void>;
  onExportAssetsCsv: () => void;
  onOpenTenantSettings?: () => void;
}

export function DashboardView({
  workspace,
  periodFilter,
  onNavigate,
  onOpenNewAsset,
  onOpenCopilot,
  onOpenOffboardingDrawer,
  onQuickCompleteTask,
  onQuickCloseVuln,
  onQuickBlockShadowIt,
  onExportAssetsCsv,
  onOpenTenantSettings,
}: DashboardViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const scoped = useMemo(() => {
    const assets =
      periodFilter === 'ALL'
        ? workspace.assets
        : workspace.assets.filter((a) => isDateInPeriod(a.acquiredAt, periodFilter));
    const offboardings =
      periodFilter === 'ALL'
        ? workspace.offboardings
        : workspace.offboardings.filter((o) =>
            isDateInPeriod(o.resignationDate, periodFilter)
          );
    const vulnerabilities =
      periodFilter === 'ALL'
        ? workspace.vulnerabilities
        : workspace.vulnerabilities.filter((v) =>
            isDateInPeriod(v.detectedAt, periodFilter)
          );
    const shadowIts =
      periodFilter === 'ALL'
        ? workspace.shadowIts
        : workspace.shadowIts.filter((s) => isDateInPeriod(s.detectedAt, periodFilter));
    return { assets, offboardings, vulnerabilities, shadowIts };
  }, [workspace, periodFilter]);

  const stats = useMemo(() => {
    const activeOffs = scoped.offboardings.filter((o) => o.status !== '승인완료');
    let unrevokedAccounts = 0;
    let totalTasks = 0;
    let completedTasks = 0;

    for (const o of scoped.offboardings) {
      for (const t of o.tasks) {
        totalTasks++;
        if (t.completed) completedTasks++;
        if (!t.completed && t.type === 'ACCOUNT_REVOKE') unrevokedAccounts++;
      }
    }

    const pendingAssets = workspace.assets.filter((a) => a.status === '반납대기');
    const highCia = workspace.assets.filter((a) => a.cia === '상');
    const midCia = workspace.assets.filter((a) => a.cia === '중');
    const lowCia = workspace.assets.filter((a) => a.cia === '하');
    const unassignedAssets = workspace.assets.filter((a) => !a.ownerId);

    const openVulns = scoped.vulnerabilities.filter(
      (v) => v.status !== '조치완료' && v.status !== '예외승인'
    );
    const highOpenVulns = openVulns.filter((v) => v.severity === '상');

    const unapprovedShadowIts = scoped.shadowIts.filter(
      (s) => s.status === '미승인(탐지)' || s.status === '검토중'
    );

    const unacceptableRisks = workspace.assets.filter(
      (a) =>
        calculateAssetRisk(a, workspace.vulnerabilities, workspace.tenant).isUnacceptable
    );

    const evaluatedSoaControls = workspace.soaControls.filter((c) => c.status !== '미이행');
    const soaTotal = evaluatedSoaControls.length;
    const soaDone = evaluatedSoaControls.filter((c) => c.status === '이행완료').length;
    const soaPct = soaTotal > 0 ? Math.round((soaDone / soaTotal) * 100) : 0;
    const scStats = calculateSelfCheckStats(workspace.selfCheckQuestions);
    const combinedReadiness = soaTotal > 0 ? Math.round((soaPct + scStats.pct) / 2) : 0;
    const avgProgress = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    const opsOpen = workspace.opsReports.filter(
      (r) => r.stage === '접수됨' || r.stage === '관찰중'
    ).length;
    const opsReported = workspace.opsReports.filter((r) => r.stage === '보고완료').length;

    const compApplicable = workspace.complianceItems.filter((c) => c.status !== '해당없음');
    const compDone = compApplicable.filter((c) => c.status === '준수').length;
    const compRate =
      compApplicable.length > 0 ? Math.round((compDone / compApplicable.length) * 100) : 0;
    const compGaps = compApplicable.filter(
      (c) => c.status === '미준수' || c.status === '보완필요'
    ).length;

    return {
      activeOffs,
      unrevokedAccounts,
      pendingAssets,
      highCia,
      midCia,
      lowCia,
      unassignedAssets,
      openVulns,
      highOpenVulns,
      unapprovedShadowIts,
      unacceptableRisks,
      soaDone,
      soaTotal,
      combinedReadiness,
      avgProgress,
      opsOpen,
      opsReported,
      compRate,
      compDone,
      compGaps,
      compTotal: compApplicable.length,
    };
  }, [workspace, scoped]);

  const deptRows = useMemo(() => {
    // 신규 워크스페이스는 등록된 부서가 없으므로 빈 목록을 반환한다(U-01).
    if (workspace.departments.length === 0) {
      return [];
    }
    const calcDeptCompliance = (list: Asset[]) => {
      // 데이터가 없으면 가짜 100%를 만들지 않고 0(미평가)으로 처리한다(U-01).
      if (list.length === 0) return 0;
      const cleanCount = list.filter((a) => {
        const risk = calculateAssetRisk(a, workspace.vulnerabilities, workspace.tenant);
        return a.status !== '반납대기' && !risk.isUnacceptable;
      }).length;
      return Math.round((cleanCount / list.length) * 100);
    };

    // 실제 등록된 부서를 기준으로 자산을 부서별로 묶어 현황을 계산한다(U-01).
    const assetsByDept = new Map<string, Asset[]>();
    for (const a of workspace.assets) {
      const owner = a.ownerId ? workspace.members.find((m) => m.id === a.ownerId) : undefined;
      const deptName =
        owner?.departmentId
          ? workspace.departments.find((d) => d.id === owner.departmentId)?.name ?? owner.dept
          : owner?.dept ?? a.location;
      if (!deptName) continue;
      const bucket = assetsByDept.get(deptName) ?? [];
      bucket.push(a);
      assetsByDept.set(deptName, bucket);
    }

    const rows: Array<{ name: string; count: number; score: number; barClass: string }> = [];
    for (const d of workspace.departments) {
      const list = assetsByDept.get(d.name) ?? [];
      rows.push({
        name: d.name,
        count: list.length,
        score: calcDeptCompliance(list),
        barClass: 'bg-indigo-600',
      });
    }
    return rows;
  }, [workspace.assets, workspace.members, workspace.departments, workspace.vulnerabilities, workspace.tenant]);

  const alerts = useMemo(() => {
    const list: Array<{
      id: string;
      badge: string;
      tone: 'danger' | 'warning';
      title: string;
      sub: string;
      btnText: string;
      onAction: () => void;
    }> = [];

    for (const off of scoped.offboardings) {
      if (off.status === '승인완료') continue;
      const emp = workspace.members.find((m) => m.id === off.memberId);
      const dday = computeDdayInfo(off.resignationDate, off.status);
      for (const t of off.tasks) {
        if (!t.completed) {
          list.push({
            id: `${off.id}-${t.id}`,
            badge:
              t.linkedShadowItId
                ? '퇴직자 섀도우 IT 미해지'
                : t.type === 'ACCOUNT_REVOKE'
                  ? '퇴직자 계정 미회수'
                  : '퇴직자 자산 미반납',
            tone: t.type === 'ACCOUNT_REVOKE' ? 'danger' : 'warning',
            title: `${emp?.name ?? off.memberId} (${emp?.dept ?? '-'}) · ${t.title}`,
            sub: `퇴직예정일 ${off.resignationDate} · ${dday.label}`,
            btnText: t.type === 'ACCOUNT_REVOKE' ? '즉시 회수' : '반납 확인',
            onAction: () => void onQuickCompleteTask(off.id, t.id),
          });
        }
      }
    }

    for (const s of stats.unapprovedShadowIts) {
      if (s.riskLevel === '상') {
        const user = workspace.members.find((m) => m.id === s.userId);
        list.push({
          id: `shadow-${s.id}`,
          badge: `비인가 섀도우 IT · ${s.id}`,
          tone: 'warning',
          title: `${s.appName} (${user?.name ?? s.userId} · ${s.dept})`,
          sub: `${s.discoveredVia} 탐지 · ${s.dataExposure}`,
          btnText: '차단·회수',
          onAction: () => void onQuickBlockShadowIt(s.id),
        });
      }
    }

    for (const v of stats.highOpenVulns) {
      const ast = workspace.assets.find((a) => a.id === v.assetId);
      list.push({
        id: `vuln-${v.id}`,
        badge: `취약점 상 · ${v.id}`,
        tone: 'danger',
        title: `[${v.assetId} ${ast?.name ?? ''}] ${v.title}`,
        sub: `${v.domain} · 조치 완료 시 위험도 자동 재계산`,
        btnText: '조치 완료',
        onAction: () => void onQuickCloseVuln(v.id),
      });
    }
    return list;
  }, [
    scoped.offboardings,
    workspace.members,
    workspace.assets,
    stats.highOpenVulns,
    stats.unapprovedShadowIts,
    onQuickCompleteTask,
    onQuickCloseVuln,
    onQuickBlockShadowIt,
  ]);

  const filteredOffboardings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scoped.offboardings.filter((off) => {
      const emp = workspace.members.find((m) => m.id === off.memberId);
      const matchSearch =
        !q ||
        (emp?.name.toLowerCase().includes(q) ?? false) ||
        (emp?.dept.toLowerCase().includes(q) ?? false) ||
        off.id.toLowerCase().includes(q);
      const matchStatus = statusFilter === 'ALL' || off.status === statusFilter;
      return matchSearch && matchStatus;
    });
  }, [scoped.offboardings, workspace.members, searchQuery, statusFilter]);

  const totalAssets = workspace.assets.length;
  const hasAssets = totalAssets > 0;
  const highPct = hasAssets ? Math.round((stats.highCia.length / totalAssets) * 100) : 0;
  const midPct = hasAssets ? Math.round((stats.midCia.length / totalAssets) * 100) : 0;
  const lowPct = hasAssets ? Math.round((stats.lowCia.length / totalAssets) * 100) : 0;
  const overallDeptCompliance =
    deptRows.length > 0 ? Math.round(deptRows.reduce((acc, r) => acc + r.score, 0) / deptRows.length) : 0;

  return (
    <div className="space-y-6">
      {/* 시작 체크리스트: 신규 워크스페이스에서 다음 행동을 안내한다(U-02). */}
      <OnboardingChecklist
        departmentCount={workspace.departments.length}
        memberCount={workspace.members.length}
        assetCount={workspace.assets.length}
        checkCount={workspace.selfCheckQuestions.length}
        companyNamed={workspace.tenant.name.trim() !== '' && workspace.tenant.name !== '내 회사'}
        onNavigate={onNavigate}
        onOpenTenantSettings={onOpenTenantSettings}
      />

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500">
            정보자산 · 섀도우 IT · 퇴직 통제 · 취약점 · ISMS-P 운영명세서 실시간 연동 ·{' '}
            <span className="text-indigo-600 font-semibold">{PERIOD_LABELS[periodFilter]}</span>
          </p>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight mt-0.5">
            통합 보안 대시보드
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('ops')}
            className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            운영현황 올리기
          </button>
          {onOpenCopilot && (
            <button
              type="button"
              onClick={onOpenCopilot}
              className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 text-indigo-300" />
              AI 보안 브리핑
            </button>
          )}
          <button
            type="button"
            onClick={onOpenNewAsset}
            className="px-3.5 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5 text-indigo-600" />
            새 정보자산 등록
          </button>
        </div>
      </div>

      {/* Top 4 KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* KPI 1 */}
        <button
          type="button"
          onClick={() => onNavigate('offboarding')}
          className="text-left bg-white rounded-xl p-5 border border-slate-200 hover:border-indigo-300 transition-colors group"
        >
          <div className="flex items-center justify-between">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <UserMinus className="w-4 h-4" />
            </div>
            <span className="text-[11px] font-medium text-slate-500">퇴직 · 자산연동</span>
          </div>
          <div className="mt-4">
            <div className="text-xs font-medium text-slate-500">진행 중 퇴직 / 미회수 계정</div>
            <div className="flex items-baseline gap-2.5 mt-1 tabular-nums">
              <span className="text-2xl font-bold text-slate-900">
                {stats.activeOffs.length}건
              </span>
              <span className="text-xs font-semibold text-rose-600">
                미회수 계정 {stats.unrevokedAccounts}건
              </span>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs tabular-nums">
            <span className="text-slate-500">
              미반납 <strong className="text-amber-700">{stats.pendingAssets.length}건</strong> · 섀도우IT{' '}
              <strong className={stats.unapprovedShadowIts.length > 0 ? 'text-rose-600' : 'text-emerald-700'}>
                {stats.unapprovedShadowIts.length}건
              </strong>
            </span>
            <span className="font-semibold text-indigo-600">{stats.avgProgress > 0 ? `평균 ${stats.avgProgress}%` : '—'}</span>
          </div>
        </button>

        {/* KPI 2 */}
        <button
          type="button"
          onClick={() => onNavigate('vuln')}
          className="text-left bg-white rounded-xl p-5 border border-rose-200 hover:border-rose-400 transition-colors group"
        >
          <div className="flex items-center justify-between">
            <div className="w-9 h-9 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
              <Bug className="w-4 h-4" />
            </div>
            <StatusBadge
              label={stats.openVulns.length > 0 ? '즉시 조치 필요' : '데이터 없음'}
              tone={stats.openVulns.length > 0 ? 'danger' : 'info'}
            />
          </div>
          <div className="mt-4">
            <div className="text-xs font-medium text-slate-500">미조치 기술적 취약점</div>
            <div className="flex items-baseline gap-2.5 mt-1 tabular-nums">
              <span className="text-2xl font-bold text-rose-600">
                {stats.openVulns.length}건
              </span>
              <span className="text-xs font-medium text-rose-600">
                심각도 상 {stats.highOpenVulns.length}건
              </span>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-rose-100 flex items-center justify-between text-xs">
            <span className="text-slate-500">KISA 주요기반시설 기준</span>
            <span className="font-semibold text-rose-600 flex items-center gap-1">
              취약점 조치 <ArrowRight className="w-3 h-3" />
            </span>
          </div>
        </button>

        {/* KPI 3 */}
        <button
          type="button"
          onClick={() => onNavigate('risk')}
          className="text-left bg-white rounded-xl p-5 border border-amber-200 hover:border-amber-400 transition-colors group"
        >
          <div className="flex items-center justify-between">
            <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
              <Activity className="w-4 h-4" />
            </div>
            <StatusBadge
              label={stats.unacceptableRisks.length > 0 ? 'DoA 기준 초과' : '기준 이내'}
              tone={stats.unacceptableRisks.length > 0 ? 'warning' : 'success'}
            />
          </div>
          <div className="mt-4">
            <div className="text-xs font-medium text-slate-500">수용불가 위험 자산</div>
            <div className="flex items-baseline gap-2.5 mt-1 tabular-nums">
              <span className="text-2xl font-bold text-amber-700">
                {stats.unacceptableRisks.length}건
              </span>
              <span className="text-xs font-medium text-slate-500">
                DoA 기준 {workspace.tenant.doaThreshold}점
              </span>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-amber-100 flex items-center justify-between text-xs tabular-nums">
            <span className="text-slate-500">
              관리 자산 <strong className="text-slate-800">{workspace.assets.length}건</strong> 연동
            </span>
            <span className="font-semibold text-amber-700 flex items-center gap-1">
              위험처리계획 <ArrowRight className="w-3 h-3" />
            </span>
          </div>
        </button>

        {/* KPI 4 */}
        <button
          type="button"
          onClick={() => onNavigate('soa')}
          className="text-left bg-white rounded-xl p-5 border border-slate-200 hover:border-indigo-300 transition-colors group"
        >
          <div className="flex items-center justify-between">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <span className="text-[11px] font-medium text-slate-500">SoA · 자가진단</span>
          </div>
          <div className="mt-4">
            <div className="text-xs font-medium text-slate-500">ISMS-P 통합 인증 준비율</div>
            <div className="flex items-baseline gap-2.5 mt-1 tabular-nums">
              <span className="text-2xl font-bold text-indigo-600">
                {stats.soaTotal > 0 ? `${stats.combinedReadiness}%` : '데이터 없음'}
              </span>
              <span className="text-xs font-medium text-slate-500">
                {stats.soaTotal > 0 ? `통제 이행 ${stats.soaDone}/${stats.soaTotal}건` : '통제 이행 —'}
              </span>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs tabular-nums">
            <span className="text-slate-500">
              CIA 상 자산 <strong className="text-slate-800">{stats.highCia.length}건</strong>
            </span>
            <span
              className={`font-semibold ${
                stats.unassignedAssets.length > 0 ? 'text-rose-600' : 'text-emerald-700'
              }`}
            >
              미지정 {stats.unassignedAssets.length}건
            </span>
          </div>
        </button>
      </div>

      {/* Operational Reporting & Korean Legal Compliance Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('ops')}
          className="text-left bg-white rounded-xl p-5 border border-slate-200 hover:border-indigo-300 transition-colors flex items-center justify-between gap-4"
        >
          <div>
            <div className="text-xs font-semibold text-indigo-600">
              운영현황 업로드 · 관찰 · 정리 · 보고
            </div>
            <div className="text-base font-bold text-slate-900 mt-1 tabular-nums">
              관찰·접수 {stats.opsOpen}건 · 보고완료 {stats.opsReported}건
            </div>
            <p className="text-xs text-slate-500 mt-1">
              점검 로그·특이사항을 올리면 AI가 자동 분류·요약하고 CISO 결재 보고서를 생성합니다.
            </p>
          </div>
          <span className="px-3 py-2 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0">
            센터 열기 <ChevronRight className="w-3.5 h-3.5" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('compliance')}
          className="text-left bg-white rounded-xl p-5 border border-slate-200 hover:border-indigo-300 transition-colors flex items-center justify-between gap-4"
        >
          <div>
            <div className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
              <Scale className="w-3.5 h-3.5 text-indigo-600" />
              개인정보보호법 · 정보통신망법 · AI 기본법 준수
            </div>
            <div className="text-base font-bold text-slate-900 mt-1 tabular-nums">
              법규 준수율 {stats.compTotal > 0 ? formatRate(stats.compDone, stats.compTotal) : '데이터 없음'} · 보완 필요 {stats.compGaps}건
            </div>
            <p className="text-xs text-slate-500 mt-1">
              침해 24h(KISA) · 유출 72h(개인정보위) 신고 시한 계산기 및 AI 법무 Gap 진단 제공
            </p>
          </div>
          <span className="px-3 py-2 rounded-lg bg-slate-100 text-slate-800 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0">
            법규 대응 <ChevronRight className="w-3.5 h-3.5" />
          </span>
        </button>
      </div>

      {/* Middle Row: Department Status & Real-time Security Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Department & CIA */}
        <div className="lg:col-span-7 bg-white rounded-xl p-6 border border-slate-200 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-indigo-600" />
                <h2 className="text-base font-semibold text-slate-900">
                  부서별 정보자산 및 보안 통제 현황
                </h2>
              </div>
              <span className="text-xs font-semibold text-indigo-700 tabular-nums">
                보안 준수율 {deptRows.length > 0 ? `${overallDeptCompliance}%` : '데이터 없음'}
              </span>
            </div>

            <div className="space-y-4">
              {deptRows.map((d) => (
                <div key={d.name}>
                  <div className="flex items-center justify-between text-xs mb-1.5 tabular-nums">
                    <span className="font-semibold text-slate-800">
                      {d.name}{' '}
                      <span className="text-slate-400 font-normal ml-1">
                        · {d.count}건 관리중
                      </span>
                    </span>
                    <span className="font-bold text-slate-800">{d.score}%</span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`${d.barClass} h-full rounded-full transition-all duration-300`}
                      style={{ width: `${d.score}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-6 pt-5 border-t border-slate-100">
            <div className="flex items-center justify-between text-xs mb-2 tabular-nums">
              <span className="font-semibold text-slate-700">
                정보자산 보안중요도(CIA) 등급 분포
              </span>
              <span className="text-slate-500">
                {hasAssets ? (
                  <>
                    상 {stats.highCia.length}건 ({highPct}%) · 중 {stats.midCia.length}건 (
                    {midPct}%) · 하 {stats.lowCia.length}건
                  </>
                ) : (
                  '등록된 정보자산이 없습니다.'
                )}
              </span>
            </div>
            <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden flex">
              {hasAssets && (
                <>
                  <div style={{ width: `${highPct}%` }} className="bg-rose-500 h-full" />
                  <div style={{ width: `${midPct}%` }} className="bg-amber-400 h-full" />
                  <div style={{ width: `${lowPct}%` }} className="bg-emerald-500 h-full" />
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-4 mt-2.5 text-[11px] text-slate-500">
              <span>상: 핵심 인프라·개인정보</span>
              <span aria-hidden="true">·</span>
              <span>중: 일반 업무 단말</span>
              <span aria-hidden="true">·</span>
              <span>하: 공용·비기밀</span>
            </div>
          </div>
        </div>

        {/* Right: Real-time Security Risk Alerts */}
        <div className="lg:col-span-5 bg-white rounded-xl p-6 border border-rose-200 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
                  <ShieldAlert className="w-4 h-4" />
                </div>
                <h2 className="text-base font-semibold text-slate-900">
                  보안 위험 알림 (즉시 조치)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('offboarding')}
                className="text-xs font-semibold text-rose-600 hover:text-rose-700 flex items-center gap-0.5 whitespace-nowrap shrink-0"
              >
                전체보기 <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="divide-y divide-slate-100">
              {alerts.length === 0 ? (
                <div className="py-10 text-center text-xs text-emerald-700 font-medium">
                  현재 미조치 보안 위험 알림이 없습니다.
                </div>
              ) : (
                alerts.slice(0, 4).map((al) => (
                  <div
                    key={al.id}
                    className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <StatusBadge label={al.badge} tone={al.tone} showIcon={false} />
                      <div className="text-xs font-semibold text-slate-900 leading-snug">
                        {al.title}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">{al.sub}</div>
                    </div>
                    <button
                      type="button"
                      onClick={al.onAction}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold transition-colors whitespace-nowrap"
                    >
                      {al.btnText}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500">
            미회수·미반납 항목이 남아 있으면 서버 검증 단계에서 최종 퇴직 결재가 차단됩니다.
          </div>
        </div>
      </div>

      {/* Bottom Row: Active Offboarding Table + Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Table */}
        <div className="lg:col-span-8 bg-white rounded-xl p-6 border border-slate-200">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-indigo-600" />
              <h2 className="text-base font-semibold text-slate-900">
                퇴직자 업무 및 연동 자산 회수 현황
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="퇴직자명, 부서 검색..."
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-indigo-500 w-44 sm:w-48"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-700 bg-white focus:outline-none focus:border-indigo-500"
              >
                <option value="ALL">전체 상태</option>
                <option value="진행중">진행중</option>
                <option value="지연">지연 (위험)</option>
                <option value="승인대기">승인대기</option>
                <option value="승인완료">승인완료</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[720px]">
              <thead>
                <tr className="border-b border-slate-200 text-[12px] font-semibold text-slate-500 bg-slate-50/70">
                  <th className="py-2.5 px-3">퇴직자 / 부서</th>
                  <th className="py-2.5 px-3">퇴직예정일</th>
                  <th className="py-2.5 px-3">연동 자산</th>
                  <th className="py-2.5 px-3">진행률</th>
                  <th className="py-2.5 px-3">상태</th>
                  <th className="py-2.5 px-3 text-right">통제 관리</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredOffboardings.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-400">
                      조건에 해당하는 퇴직 건이 없습니다.
                    </td>
                  </tr>
                ) : (
                  filteredOffboardings.map((off) => {
                    const emp = workspace.members.find((m) => m.id === off.memberId);
                    const done = off.tasks.filter((t) => t.completed).length;
                    const total = off.tasks.length;
                    const pct = total > 0 ? Math.round((done / total) * 100) : 100;
                    const linkedCount = off.tasks.filter((t) => t.linkedAssetId).length;
                    const dday = computeDdayInfo(off.resignationDate, off.status);

                    const tone =
                      off.status === '승인완료'
                        ? 'success'
                        : off.status === '지연' || dday.isOverdue
                          ? 'danger'
                          : off.status === '승인대기'
                            ? 'warning'
                            : 'info';

                    return (
                      <tr
                        key={off.id}
                        onClick={() => onOpenOffboardingDrawer(off.id)}
                        className="hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-900">
                            {emp?.name ?? off.memberId}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {emp?.dept ?? '-'} · {emp?.roleTitle ?? '-'}
                          </div>
                        </td>
                        <td className="py-3 px-3 tabular-nums">
                          <div className="font-medium text-slate-800">{off.resignationDate}</div>
                          <div
                            className={`text-[11px] ${
                              dday.isOverdue ? 'text-rose-600 font-semibold' : 'text-slate-400'
                            }`}
                          >
                            {dday.label}
                          </div>
                        </td>
                        <td className="py-3 px-3 tabular-nums">
                          <span className="inline-flex items-center gap-1 text-slate-700 font-medium">
                            <Link2 className="w-3.5 h-3.5 text-indigo-600" />
                            {linkedCount}건
                          </span>
                        </td>
                        <td className="py-3 px-3 w-36 tabular-nums">
                          <div className="flex items-center justify-between text-[11px] mb-1">
                            <span className="font-semibold text-slate-700">{pct}%</span>
                            <span className="text-slate-400">
                              {done}/{total}
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                pct === 100 ? 'bg-emerald-600' : 'bg-indigo-600'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <StatusBadge label={off.status} tone={tone} />
                        </td>
                        <td className="py-3 px-3 text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenOffboardingDrawer(off.id);
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-indigo-400 text-indigo-600 font-semibold text-[11px] whitespace-nowrap shrink-0"
                          >
                            체크리스트 열기
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Quick Actions */}
        <div className="lg:col-span-4 bg-white rounded-xl p-6 border border-slate-200 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 mb-4">
              <Zap className="w-4 h-4 text-indigo-600" />
              <h2 className="text-base font-semibold text-slate-900">빠른 보안 작업</h2>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onNavigate('ops')}
                className="p-3.5 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-slate-50 transition-colors flex flex-col items-center text-center gap-1.5"
              >
                <Send className="w-4 h-4 text-indigo-600" />
                <span className="text-xs font-semibold text-slate-800">운영현황 보고</span>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  관찰·접수 {stats.opsOpen}건
                </span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('compliance')}
                className="p-3.5 rounded-lg border border-slate-200 hover:border-amber-300 hover:bg-slate-50 transition-colors flex flex-col items-center text-center gap-1.5"
              >
                <Scale className="w-4 h-4 text-amber-600" />
                <span className="text-xs font-semibold text-slate-800">법규 컴플라이언스</span>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  보완 {stats.compGaps}건 · 24h/72h
                </span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('shadowit')}
                className="p-3.5 rounded-lg border border-slate-200 hover:border-rose-300 hover:bg-slate-50 transition-colors flex flex-col items-center text-center gap-1.5"
              >
                <EyeOff className="w-4 h-4 text-rose-600" />
                <span className="text-xs font-semibold text-slate-800">섀도우 IT 통제</span>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  미승인 {stats.unapprovedShadowIts.length}건 점검
                </span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('stats')}
                className="p-3.5 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-slate-50 transition-colors flex flex-col items-center text-center gap-1.5"
              >
                <BarChart3 className="w-4 h-4 text-indigo-600" />
                <span className="text-xs font-semibold text-slate-800">기간별 통계·결산</span>
                <span className="text-[11px] text-slate-400">반기·연도별 관리</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('vuln')}
                className="p-3.5 rounded-lg border border-slate-200 hover:border-rose-300 hover:bg-slate-50 transition-colors flex flex-col items-center text-center gap-1.5"
              >
                <Bug className="w-4 h-4 text-rose-600" />
                <span className="text-xs font-semibold text-slate-800">취약점 진단</span>
                <span className="text-[11px] text-slate-400">KISA 규칙 스캔</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('print')}
                className="p-3.5 rounded-lg border border-slate-200 hover:border-slate-400 hover:bg-slate-50 transition-colors flex flex-col items-center text-center gap-1.5"
              >
                <Printer className="w-4 h-4 text-slate-700" />
                <span className="text-xs font-semibold text-slate-800">결재 문서 출력</span>
                <span className="text-[11px] text-slate-400">스냅샷·PDF 양식</span>
              </button>
            </div>
          </div>

          <div className="mt-4 pt-4 border-t border-slate-100 flex items-center justify-between">
            <div className="text-[11px] text-slate-500">
              <strong className="text-slate-800 block">정보자산 대장 CSV 내보내기</strong>
              <span>현재 자산 목록 기준 다운로드</span>
            </div>
            <button
              type="button"
              onClick={onExportAssetsCsv}
              className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
