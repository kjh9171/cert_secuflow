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
import type { Member } from '../shared/types';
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

/** 사이드바·헤더 배지용 집계 타입 (App.tsx badges useMemo 반환형) */
export interface BadgeCounts {
  offboarding: number;
  assets: number;
  shadowit: number;
  vuln: number;
  risk: number;
  ops: number;
  compliance: number;
  alerts: Array<{ id: string; title: string; sub: string; tab: NavTab }>;
}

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
  currentMemberId: string;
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
  currentMemberId,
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

  // 업무 중심 데이터: 내 할 일, 승인 대기, 위험 알림, 진행 중인 보안 업무
  const myTasks = useMemo(() => {
    const tasks: Array<{
      id: string;
      type: 'checklist' | 'offboarding' | 'approval';
      title: string;
      sub: string;
      dueDate?: string;
      priority: 'high' | 'medium' | 'low';
      onAction: () => void;
    }> = [];

    // 내 체크리스트 태스크 (진행중, 미착수)
    for (const instance of workspace.checklistInstances) {
      if (instance.memberId !== currentMemberId && instance.status !== '완료') continue;
      for (const task of workspace.checklistTasks) {
        if (task.instanceId !== instance.id) continue;
        if (task.status === '완료' || task.status === '해당없음') continue;
        if (task.assigneeId && task.assigneeId !== currentMemberId) continue;
        tasks.push({
          id: `checklist-${task.id}`,
          type: 'checklist',
          title: task.title,
          sub: `체크리스트: ${workspace.checklistTemplates.find(t => t.id === instance.templateId)?.name ?? instance.templateId}`,
          dueDate: task.dueDate,
          priority: task.dueDate ? (new Date(task.dueDate) < new Date() ? 'high' : 'medium') : 'low',
          onAction: () => onNavigate('checklists'),
        });
      }
    }

    // 퇴직자 태스크 — 역할 게이트: OWNER/SECURITY_ADMIN(전 부서)·ASSET_OWNER(본인 부서 자산 회수)만.
    // VIEWER/AUDITOR는 퇴직 통제 업무가 개인 업무 목록에 섞이지 않도록 제외(메뉴에서도 숨김).
    const myRole = workspace.members.find((m) => m.id === currentMemberId)?.rbacRole;
    const isOffboardingAdmin = myRole === 'OWNER' || myRole === 'SECURITY_ADMIN';
    if (isOffboardingAdmin) {
      for (const off of workspace.offboardings) {
        if (off.status === '승인완료') continue;
        for (const t of off.tasks) {
          if (t.completed) continue;
          tasks.push({
            id: `offboarding-${off.id}-${t.id}`,
            type: 'offboarding',
            title: t.title,
            sub: `퇴직자: ${workspace.members.find(m => m.id === off.memberId)?.name ?? off.memberId} · ${t.type}`,
            dueDate: off.resignationDate,
            priority: 'high',
            onAction: () => onOpenOffboardingDrawer(off.id),
          });
        }
      }
    } else if (myRole === 'ASSET_OWNER') {
      const myDept = workspace.members.find((m) => m.id === currentMemberId)?.dept;
      for (const off of workspace.offboardings) {
        if (off.status === '승인완료') continue;
        const offDept = workspace.members.find((m) => m.id === off.memberId)?.dept;
        if (offDept !== myDept) continue; // 본인 부서 퇴직 건만(자산 회수 업무)
        for (const t of off.tasks) {
          if (t.completed) continue;
          tasks.push({
            id: `offboarding-${off.id}-${t.id}`,
            type: 'offboarding',
            title: t.title,
            sub: `퇴직자: ${workspace.members.find(m => m.id === off.memberId)?.name ?? off.memberId} · ${t.type}`,
            dueDate: off.resignationDate,
            priority: 'high',
            onAction: () => onOpenOffboardingDrawer(off.id),
          });
        }
      }
    }

    // 마감일 기준 정렬 (긴급한 것 먼저)
    return tasks
      .sort((a, b) => {
        if (!a.dueDate && !b.dueDate) return 0;
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
      })
      .slice(0, 5);
  }, [workspace, currentMemberId, onNavigate, onOpenOffboardingDrawer]);

  const myApprovalsPending = useMemo(() => {
    const approvals: Array<{
      id: string;
      title: string;
      requester: string;
      type: string;
      requestedAt: string;
      onAction: () => void;
    }> = [];

    // 승인자로 지정된 대기 중인 결재 (결재 단계는 workspace.approvalSteps에 requestId로 저장됨)
    for (const req of workspace.approvalRequests) {
      if (req.status !== 'reviewing' && req.status !== 'submitted') continue;
      const currentStep = workspace.approvalSteps.find(
        (s) => s.requestId === req.id && s.sequence === req.currentStep,
      );
      if (!currentStep) continue; // 결재 단계 미생성(결재자 지정 대기)
      if (currentStep.approverId !== currentMemberId) continue;
      if (currentStep.decision) continue; // 이미 처리함
      approvals.push({
        id: req.id,
        title: req.title,
        requester: workspace.members.find(m => m.id === req.requesterId)?.name ?? req.requesterId,
        type: req.type,
        requestedAt: req.createdAt,
        onAction: () => onNavigate('approvals'),
      });
    }

    return approvals.slice(0, 5);
  }, [workspace, currentMemberId, onNavigate]);

  const securityRiskAlerts = useMemo(() => {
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
    return list.slice(0, 4);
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

  const ongoingSecurityWork = useMemo(() => {
    const work: Array<{
      id: string;
      title: string;
      progress: number;
      status: string;
      onAction: () => void;
    }> = [];

    // 진행 중인 퇴직 건
    for (const off of workspace.offboardings) {
      if (off.status === '승인완료') continue;
      const done = off.tasks.filter((t) => t.completed).length;
      const total = off.tasks.length;
      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
      work.push({
        id: `off-${off.id}`,
        title: `퇴직 처리: ${workspace.members.find(m => m.id === off.memberId)?.name ?? off.memberId}`,
        progress: pct,
        status: off.status,
        onAction: () => onOpenOffboardingDrawer(off.id),
      });
    }

    // 진행 중인 운영현황 보고
    for (const ops of workspace.opsReports) {
      if (ops.stage === '보고완료') continue;
      work.push({
        id: `ops-${ops.id}`,
        title: `운영현황: ${ops.title}`,
        progress: ops.stage === '정리완료' ? 75 : ops.stage === '관찰중' ? 50 : 25,
        status: ops.stage,
        onAction: () => onNavigate('ops'),
      });
    }

    // 진행 중인 취약점 조치
    for (const v of stats.openVulns) {
      if (v.status === '조치완료' || v.status === '예외승인') continue;
      work.push({
        id: `vuln-${v.id}`,
        title: `취약점 조치: ${v.title}`,
        progress: v.status === '조치중' ? 50 : 0,
        status: v.status,
        onAction: () => onNavigate('vuln'),
      });
    }

    return work.slice(0, 4);
  }, [workspace, stats.openVulns, onNavigate, onOpenOffboardingDrawer]);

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
      {/* Onboarding Checklist for new workspace */}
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

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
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

      {/* Work-centric Main Row: Today's Tasks, Approvals Pending, Risk Alerts, Ongoing Work */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Today's Tasks & Approvals Pending */}
        <div className="lg:col-span-7 space-y-5">
          {/* Today's Tasks */}
          <div className="bg-white rounded-xl p-5 border border-slate-200">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-indigo-600" />
                <h2 className="text-base font-semibold text-slate-900">오늘 처리할 업무</h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('checklists')}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 flex items-center gap-0.5 whitespace-nowrap shrink-0"
              >
                전체보기 <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {myTasks.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400">
                  오늘 처리할 할당 업무가 없습니다.
                </div>
              ) : (
                myTasks.map((task) => (
                  <div
                    key={task.id}
                    className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <StatusBadge
                          label={
                            task.type === 'checklist'
                              ? '체크리스트'
                              : task.type === 'offboarding'
                              ? '퇴직 업무'
                              : '결재'
                          }
                          tone={task.priority === 'high' ? 'danger' : task.priority === 'medium' ? 'warning' : 'info'}
                          showIcon={false}
                        />
                        <span className="text-xs font-semibold text-slate-900 leading-snug">
                          {task.title}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-2">
                        <span>{task.sub}</span>
                        {task.dueDate && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className={new Date(task.dueDate) < new Date() ? 'text-rose-600 font-semibold' : ''}>
                              마감: {new Date(task.dueDate).toLocaleDateString('ko-KR')}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={task.onAction}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold transition-colors whitespace-nowrap"
                    >
                      처리하기
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Approvals Pending */}
          <div className="bg-white rounded-xl p-5 border border-slate-200">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Send className="w-4 h-4 text-amber-600" />
                <h2 className="text-base font-semibold text-slate-900">승인 대기</h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('approvals')}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 flex items-center gap-0.5 whitespace-nowrap shrink-0"
              >
                전체보기 <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {myApprovalsPending.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400">
                  내가 승인할 결재 건이 없습니다.
                </div>
              ) : (
                myApprovalsPending.map((appr) => (
                  <div
                    key={appr.id}
                    className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <StatusBadge label="승인대기" tone="warning" showIcon={false} />
                        <span className="text-xs font-semibold text-slate-900 leading-snug">
                          {appr.title}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-2">
                        <span>신청자: {appr.requester}</span>
                        <span aria-hidden="true">·</span>
                        <span>{appr.type}</span>
                        <span aria-hidden="true">·</span>
                        <span>{new Date(appr.requestedAt).toLocaleDateString('ko-KR')}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={appr.onAction}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold transition-colors whitespace-nowrap"
                    >
                      검토하기
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Right: Risk Alerts & Ongoing Security Work */}
        <div className="lg:col-span-5 space-y-5">
          {/* Security Risk Alerts */}
          <div className="bg-white rounded-xl p-5 border border-rose-200">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
                  <ShieldAlert className="w-4 h-4" />
                </div>
                <h2 className="text-base font-semibold text-slate-900">
                  위험 알림 (즉시 조치)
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
              {securityRiskAlerts.length === 0 ? (
                <div className="py-6 text-center text-xs text-emerald-700 font-medium">
                  현재 미조치 보안 위험 알림이 없습니다.
                </div>
              ) : (
                securityRiskAlerts.map((al) => (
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

            <div className="mt-3 pt-3 border-t border-slate-100 text-[11px] text-slate-500">
              미회수·미반납 항목이 남아 있으면 서버 검증 단계에서 최종 퇴직 결재가 차단됩니다.
            </div>
          </div>

          {/* Ongoing Security Work */}
          <div className="bg-white rounded-xl p-5 border border-slate-200">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-amber-600" />
                <h2 className="text-base font-semibold text-slate-900">
                  진행 중인 보안 업무
                </h2>
              </div>
            </div>

            <div className="space-y-4">
              {ongoingSecurityWork.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400">
                  진행 중인 보안 업무가 없습니다.
                </div>
              ) : (
                ongoingSecurityWork.map((work) => (
                  <div key={work.id} className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-900 truncate pr-2">
                        {work.title}
                      </span>
                      <span className="text-xs font-medium text-slate-600">{work.status}</span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          work.progress === 100 ? 'bg-emerald-600' : 'bg-indigo-600'
                        }`}
                        style={{ width: `${work.progress}%` }}
                      />
                    </div>
                    <div className="text-right text-[11px] text-slate-500">
                      {work.progress}%
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => onNavigate('ops')}
                className="w-full text-left px-3 py-2 rounded-lg bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 flex items-center gap-2"
              >
                <BarChart3 className="w-3.5 h-3.5 text-indigo-600" />
                운영현황 보고 센터에서 전체 현황 보기
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom: Department Status & Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Department & CIA */}
        <div className="lg:col-span-7 bg-white rounded-xl p-5 border border-slate-200">
          <div className="flex items-center justify-between mb-4">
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
            {deptRows.length === 0 && (
              <div className="py-6 text-center text-xs text-slate-400">
                등록된 부서가 없습니다. 조직·임직원 메뉴에서 부서를 추가하세요.
              </div>
            )}
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100">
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

        {/* Right: Quick Actions */}
        <div className="lg:col-span-5 bg-white rounded-xl p-5 border border-slate-200 flex flex-col justify-between">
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

      {/* 5-Step Getting Started Guide (for new workspaces) */}
      {workspace.assets.length === 0 && workspace.members.length <= 1 && (
        <div className="mt-6 bg-white rounded-xl p-5 border border-indigo-200">
          <div className="flex items-center gap-2 mb-4">
            <Sparkles className="w-4 h-4 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">5단계 시작 가이드</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <button
              type="button"
              onClick={() => onNavigate('organization')}
              className="p-3 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-slate-50 transition-colors text-left"
            >
              <div className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center text-xs font-bold mb-2">1</div>
              <span className="text-xs font-semibold text-slate-800">회사·부서 설정</span>
              <p className="text-[11px] text-slate-500 mt-1">조직도와 부서 구성</p>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('organization')}
              className="p-3 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-slate-50 transition-colors text-left"
            >
              <div className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center text-xs font-bold mb-2">2</div>
              <span className="text-xs font-semibold text-slate-800">임직원 등록</span>
              <p className="text-[11px] text-slate-500 mt-1">구성원 정보 입력</p>
            </button>
            <button
              type="button"
              onClick={onOpenNewAsset}
              className="p-3 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-slate-50 transition-colors text-left"
            >
              <div className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center text-xs font-bold mb-2">3</div>
              <span className="text-xs font-semibold text-slate-800">자산 등록</span>
              <p className="text-[11px] text-slate-500 mt-1">정보자산 대장 작성</p>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('checklists')}
              className="p-3 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-slate-50 transition-colors text-left"
            >
              <div className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center text-xs font-bold mb-2">4</div>
              <span className="text-xs font-semibold text-slate-800">첫 점검 실행</span>
              <p className="text-[11px] text-slate-500 mt-1">보안 체크리스트 시작</p>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('soa')}
              className="p-3 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-slate-50 transition-colors text-left"
            >
              <div className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center text-xs font-bold mb-2">5</div>
              <span className="text-xs font-semibold text-slate-800">인증 준비율 확인</span>
              <p className="text-[11px] text-slate-500 mt-1">ISMS-P 현황 점검</p>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
