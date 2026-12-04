import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  Clock,
  Download,
  FileJson,
  Inbox,
  KeyRound,
  ListChecks,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  UserMinus,
  Users,
  type LucideIcon,
} from 'lucide-react';
import {
  fetchEvidenceExport,
  fetchSecurityOperationsReport,
  type SecurityOperationsReport,
} from '../lib/api';
import { formatKoreaTime } from '../shared/risk';
import type { WorkspaceSnapshot } from '../shared/types';
import { StatusBadge, type ToastMessage } from './StatusBadge';

export interface ReportsViewProps {
  workspace: WorkspaceSnapshot;
  canManage: boolean;
  onToast: (msg: string, tone?: ToastMessage['tone']) => void;
  onRefresh: () => Promise<void>;
}

interface ExportInfo {
  docNo: string;
  exportHash: string;
  ok: boolean;
  totalRows: number;
  latestHash: string;
  verifiedAt: string;
  brokenAt?: number;
}

type KpiTone = 'neutral' | 'warning' | 'danger';

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function formatDue(value?: string): string {
  return value ? value.slice(0, 10) : '—';
}

interface RiskItemProps {
  title: string;
  status: string;
  tone: KpiTone;
  due: string;
  owner: string;
}

function RiskItem({ title, status, tone, due, owner }: RiskItemProps) {
  return (
    <li className="py-3 px-4 hover:bg-slate-50/70">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-semibold text-slate-900 leading-snug break-words">
          {title}
        </p>
        <StatusBadge label={status} tone={tone} showIcon={false} />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1 tabular-nums">
          <CalendarDays className="w-3 h-3" />
          {due}
        </span>
        <span className="inline-flex items-center gap-1">
          <Users className="w-3 h-3" />
          {owner}
        </span>
      </div>
    </li>
  );
}

export function ReportsView({
  workspace,
  canManage,
  onToast,
  onRefresh,
}: ReportsViewProps) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [report, setReport] = useState<SecurityOperationsReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportInfo, setExportInfo] = useState<ExportInfo | null>(null);

  const toastRef = useRef(onToast);
  const refreshRef = useRef(onRefresh);

  useEffect(() => {
    toastRef.current = onToast;
    refreshRef.current = onRefresh;
  }, [onToast, onRefresh]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetchSecurityOperationsReport()
      .then((res) => {
        if (alive) setReport(res.report);
      })
      .catch((err: unknown) => {
        if (alive) {
          toastRef.current(errorMessage(err, '보안운영 현황 보고서를 불러오지 못했습니다.'), 'error');
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const canExport =
    canManage || workspace.members.some((m) => m.rbacRole === 'AUDITOR');

  const memberName = (id?: string): string => {
    if (!id) return '미지정';
    return workspace.members.find((m) => m.id === id)?.name ?? id;
  };

  const accountOwner = (accountId: string): string => {
    const account = workspace.employeeAccounts.find((a) => a.id === accountId);
    return memberName(account?.memberId);
  };

  const approvalDue = (requestId: string): string => {
    const request = workspace.approvalRequests.find((r) => r.id === requestId);
    return request?.createdAt ? `${formatDue(request.createdAt)} 요청` : '기한 미설정';
  };

  const approvalOwner = (requestId: string): string => {
    const step = workspace.approvalSteps
      .filter((s) => s.requestId === requestId && !s.decision)
      .sort((a, b) => a.sequence - b.sequence)[0];
    const request = workspace.approvalRequests.find((r) => r.id === requestId);
    return memberName(step?.approverId ?? request?.requesterId);
  };

  const handleSearch = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const res = await fetchSecurityOperationsReport(from.trim() || undefined, to.trim() || undefined);
      setReport(res.report);
      await refreshRef.current();
    } catch (err) {
      toastRef.current(errorMessage(err, '보고서 조회에 실패했습니다.'), 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await fetchEvidenceExport();
      const payload = res.payload;
      const docNo =
        typeof payload.documentNo === 'string' && payload.documentNo
          ? payload.documentNo
          : `${workspace.tenant.docPrefix}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-EVD`;

      // 서버가 SHA-256을 계산할 때 사용한 직렬화(JSON.stringify(payload))와
      // 동일한 바이트를 내려받아야 화면의 해시로 파일 무결성을 검증할 수 있다.
      const blob = new Blob([JSON.stringify(payload)], {
        type: 'application/json;charset=utf-8;',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${docNo}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);

      const raw = (payload.auditVerification ?? {}) as {
        ok?: boolean;
        totalRows?: number;
        latestHash?: string;
        verifiedAt?: string;
        brokenAt?: number;
      };
      setExportInfo({
        docNo,
        exportHash: res.exportHash,
        ok: Boolean(raw.ok),
        totalRows: Number(raw.totalRows ?? 0),
        latestHash: typeof raw.latestHash === 'string' ? raw.latestHash : '',
        verifiedAt: typeof raw.verifiedAt === 'string' ? raw.verifiedAt : new Date().toISOString(),
        brokenAt: typeof raw.brokenAt === 'number' ? raw.brokenAt : undefined,
      });
      toastRef.current(`감사 증적 ${docNo}.json이 다운로드되었습니다.`, 'success');

      try {
        await refreshRef.current();
      } catch (refreshErr) {
        toastRef.current(
          errorMessage(refreshErr, '워크스페이스 최신화에 실패했습니다.'),
          'error'
        );
      }
    } catch (err) {
      toastRef.current(errorMessage(err, '감사 증적 내보내기에 실패했습니다.'), 'error');
    } finally {
      setExporting(false);
    }
  };

  const kpis: Array<{
    key: string;
    label: string;
    unit: string;
    icon: LucideIcon;
    tone: KpiTone;
  }> = [
    { key: 'totalMembers', label: '재직자', unit: '명', icon: Users, tone: 'neutral' },
    { key: 'totalAssets', label: '자산', unit: '건', icon: Server, tone: 'neutral' },
    { key: 'activeAccounts', label: '활성계정', unit: '개', icon: KeyRound, tone: 'neutral' },
    { key: 'checklistOverdue', label: '체크리스트 기한초과', unit: '건', icon: ListChecks, tone: 'danger' },
    { key: 'accountReviewOverdue', label: '계정검토 기한초과', unit: '건', icon: ShieldAlert, tone: 'warning' },
    { key: 'pendingApprovals', label: '결재대기', unit: '건', icon: Clock, tone: 'warning' },
    { key: 'offboardingInProgress', label: '퇴사진행', unit: '건', icon: UserMinus, tone: 'danger' },
  ];

  const toneClass = (tone: KpiTone) => {
    if (tone === 'danger') {
      return {
        card: 'border-rose-200 bg-rose-50/70',
        icon: 'bg-rose-100 text-rose-600',
        value: 'text-rose-700',
      };
    }
    if (tone === 'warning') {
      return {
        card: 'border-amber-200 bg-amber-50/70',
        icon: 'bg-amber-100 text-amber-700',
        value: 'text-amber-700',
      };
    }
    return {
      card: 'border-slate-200 bg-white',
      icon: 'bg-indigo-50 text-indigo-600',
      value: 'text-slate-900',
    };
  };

  return (
    <div className="space-y-5">
      {/* Header & 기간 필터 */}
      <section className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              보안운영 현황 · 감사 증적 보고
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              부서별 자산·계정 현황과 기한초과·미결 업무를 한 화면에서 확인하고, 감사 증적을 내보냅니다.
            </p>
            {report && (
              <p className="text-[11px] text-slate-400 mt-1 tabular-nums">
                조회기준 {report.criteria.from ?? '전체'} ~ {report.criteria.to ?? '전체'} · 데이터 기준{' '}
                {formatKoreaTime(report.criteria.dataAsOf)}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-2 shrink-0">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                시작일 (from)
              </label>
              <input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-800"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                종료일 (to)
              </label>
              <input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-800"
              />
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleSearch()}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              조회
            </button>
          </div>
        </div>
      </section>

      {/* KPI 카드 그리드 */}
      <section>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
          {kpis.map((kpi) => {
            const Icon = kpi.icon;
            const style = toneClass(kpi.tone);
            const value = report?.kpi?.[kpi.key] ?? 0;
            return (
              <div
                key={kpi.key}
                className={`rounded-xl border p-4 space-y-2 ${style.card}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-600 leading-tight">
                    {kpi.label}
                  </span>
                  <span className={`p-1.5 rounded-lg shrink-0 ${style.icon}`}>
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className={`text-2xl font-bold tabular-nums ${style.value}`}>
                  {value}
                  <span className="ml-1 text-[11px] font-medium text-slate-500">
                    {kpi.unit}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 부서별 현황 */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-slate-900">부서별 현황</h2>
          <span className="text-[11px] text-slate-400">
            {report?.departmentSummary.length ?? 0}개 부서
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[520px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                <th className="py-3 px-4">부서</th>
                <th className="py-3 px-4 text-right">임직원</th>
                <th className="py-3 px-4 text-right">자산</th>
                <th className="py-3 px-4 text-right">활성계정</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
              {(report?.departmentSummary ?? []).map((dept) => (
                <tr key={dept.departmentId} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-semibold text-slate-900">
                    {dept.name}
                  </td>
                  <td className="py-3 px-4 text-right text-slate-700">
                    {dept.memberCount}명
                  </td>
                  <td className="py-3 px-4 text-right text-slate-700">
                    {dept.assets}건
                  </td>
                  <td className="py-3 px-4 text-right text-slate-700">
                    {dept.activeAccounts}개
                  </td>
                </tr>
              ))}
              {(report?.departmentSummary.length ?? 0) === 0 && (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-xs text-slate-400">
                    {loading ? '조회 중입니다...' : '표시할 부서 현황이 없습니다.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 위험·미결 목록 */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        <div className="bg-white rounded-xl border border-rose-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-rose-100 bg-rose-50/60 flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-rose-800 inline-flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" />
              기한초과 체크리스트
            </h2>
            <span className="text-[11px] font-semibold text-rose-700 tabular-nums">
              {report?.overdueChecklists.length ?? 0}건
            </span>
          </div>
          <ul className="divide-y divide-slate-100">
            {(report?.overdueChecklists ?? []).map((task) => (
              <RiskItem
                key={task.id}
                title={task.title}
                status={task.status}
                tone={task.status === '미착수' ? 'danger' : 'warning'}
                due={formatDue(task.dueDate)}
                owner={memberName(task.assigneeId)}
              />
            ))}
            {(report?.overdueChecklists.length ?? 0) === 0 && (
              <li className="px-4 py-8 text-center text-xs text-slate-400 inline-flex w-full items-center justify-center gap-1.5">
                <Inbox className="w-3.5 h-3.5" /> 기한초과 항목이 없습니다.
              </li>
            )}
          </ul>
        </div>

        <div className="bg-white rounded-xl border border-amber-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-amber-100 bg-amber-50/60 flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-amber-800 inline-flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4" />
              계정 검토 초과
            </h2>
            <span className="text-[11px] font-semibold text-amber-700 tabular-nums">
              {report?.accountReviews.length ?? 0}건
            </span>
          </div>
          <ul className="divide-y divide-slate-100">
            {(report?.accountReviews ?? []).map((account) => (
              <RiskItem
                key={account.id}
                title={`${account.provider} · ${account.username}`}
                status="검토 초과"
                tone="warning"
                due={formatDue(account.reviewDueAt)}
                owner={accountOwner(account.id)}
              />
            ))}
            {(report?.accountReviews.length ?? 0) === 0 && (
              <li className="px-4 py-8 text-center text-xs text-slate-400 inline-flex w-full items-center justify-center gap-1.5">
                <Inbox className="w-3.5 h-3.5" /> 검토 초과 계정이 없습니다.
              </li>
            )}
          </ul>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 bg-slate-50 flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-800 inline-flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-indigo-600" />
              결재 대기
            </h2>
            <span className="text-[11px] font-semibold text-indigo-700 tabular-nums">
              {report?.pendingApprovalList.length ?? 0}건
            </span>
          </div>
          <ul className="divide-y divide-slate-100">
            {(report?.pendingApprovalList ?? []).map((request) => (
              <RiskItem
                key={request.id}
                title={request.title}
                status={request.type}
                tone="neutral"
                due={approvalDue(request.id)}
                owner={approvalOwner(request.id)}
              />
            ))}
            {(report?.pendingApprovalList.length ?? 0) === 0 && (
              <li className="px-4 py-8 text-center text-xs text-slate-400 inline-flex w-full items-center justify-center gap-1.5">
                <Inbox className="w-3.5 h-3.5" /> 대기 중인 결재가 없습니다.
              </li>
            )}
          </ul>
        </div>
      </section>

      {/* 감사 증적 내보내기 (canManage 또는 AUDITOR 전용) */}
      {canExport && (
        <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 inline-flex items-center gap-1.5">
                <FileJson className="w-4 h-4 text-indigo-600" />
                감사 증적 내보내기
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                개인정보가 마스킹된 감사 이벤트·결재·체크리스트 증적과 SHA-256 해시, 감사체인 무결성 결과를 JSON으로 내려받습니다.
              </p>
            </div>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExport()}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60 whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              {exporting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              감사 증적 내보내기
            </button>
          </div>

          {exportInfo && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold text-slate-500">문서번호</p>
                  <p className="font-mono font-semibold text-slate-900 break-all">
                    {exportInfo.docNo}
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold text-slate-500">내보낸 시각 (KST)</p>
                  <p className="text-slate-800 tabular-nums">
                    {formatKoreaTime(exportInfo.verifiedAt)}
                  </p>
                </div>
              </div>

              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-slate-500 inline-flex items-center gap-1">
                  <Lock className="w-3 h-3" /> SHA-256 (증적 파일 해시)
                </p>
                <p className="font-mono text-[11px] text-slate-800 break-all bg-white border border-slate-200 rounded p-2">
                  {exportInfo.exportHash}
                </p>
              </div>

              <div
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold ${
                  exportInfo.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {exportInfo.ok ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>
                  {exportInfo.ok
                    ? `감사체인 무결성 확인 · ${exportInfo.totalRows}건 검증 정상`
                    : `감사체인 무결성 실패 · seq ${exportInfo.brokenAt ?? '불명'}에서 불일치`}
                </span>
                <RefreshCw className="w-3 h-3 ml-auto opacity-60 shrink-0" />
              </div>

              {exportInfo.latestHash && (
                <p className="font-mono text-[11px] text-slate-500 break-all">
                  최신 체인 해시: {exportInfo.latestHash.slice(0, 16)}…
                  {exportInfo.latestHash.slice(-16)}
                </p>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
