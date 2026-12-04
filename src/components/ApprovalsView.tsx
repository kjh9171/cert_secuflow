import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  History,
  Inbox,
  ListChecks,
  MessageSquareWarning,
  Plus,
  RotateCw,
  Send,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import {
  cancelApproval,
  createApproval,
  decideApproval,
  executeApproval,
  fetchApprovals,
  submitApproval,
} from '../lib/api';
import { formatKoreaTime } from '../shared/risk';
import type {
  ApprovalDecision,
  ApprovalRequest,
  ApprovalStatus,
  ApprovalType,
  WorkspaceSnapshot,
} from '../shared/types';
import { StatusBadge, type StatusTone, type ToastMessage } from './StatusBadge';

export interface ApprovalsViewProps {
  workspace: WorkspaceSnapshot;
  currentMemberId: string;
  canManage: boolean;
  onToast: (msg: string, tone?: ToastMessage['tone']) => void;
  onRefresh: () => Promise<void>;
}

const APPROVAL_TYPES: ApprovalType[] = [
  'ACCESS_GRANT',
  'ASSET_ISSUE',
  'ASSET_RETURN',
  'PRIVILEGED_ACCESS',
  'SECURITY_EXCEPTION',
  'DATA_EXPORT',
  'OFFBOARD_EXCEPTION',
  'RISK_ACCEPTANCE',
];

const TYPE_LABELS: Record<ApprovalType, string> = {
  ACCESS_GRANT: '접근권한',
  ASSET_ISSUE: '자산지급',
  ASSET_RETURN: '자산반납',
  PRIVILEGED_ACCESS: '특권권한',
  SECURITY_EXCEPTION: '보안예외',
  DATA_EXPORT: '외부반출',
  OFFBOARD_EXCEPTION: '퇴사예외',
  RISK_ACCEPTANCE: '위험수용',
};

// 상위 권한(SECURITY_ADMIN 결재선)을 요구하는 고위험 유형 — 서버의 defaultApproverFor와 동일한 분류
const HIGH_RISK_TYPES: ApprovalType[] = [
  'PRIVILEGED_ACCESS',
  'SECURITY_EXCEPTION',
  'DATA_EXPORT',
  'RISK_ACCEPTANCE',
];

const STATUS_LABELS: Record<ApprovalStatus, string> = {
  draft: '초안',
  submitted: '제출',
  reviewing: '검토중',
  approved: '승인',
  rejected: '반려',
  changes_requested: '보완요청',
  processing: '처리중',
  completed: '완료',
  cancelled: '취소',
  expired: '만료',
};

const STATUS_TONES: Record<ApprovalStatus, StatusTone> = {
  draft: 'neutral',
  submitted: 'info',
  reviewing: 'warning',
  approved: 'success',
  rejected: 'danger',
  changes_requested: 'warning',
  processing: 'info',
  completed: 'success',
  cancelled: 'neutral',
  expired: 'danger',
};

const STATUS_FILTERS: ApprovalStatus[] = [
  'draft',
  'submitted',
  'reviewing',
  'approved',
  'rejected',
  'changes_requested',
  'processing',
  'completed',
  'cancelled',
  'expired',
];

const DECISION_LABELS: Record<ApprovalDecision, string> = {
  approve: '승인',
  reject: '반려',
  request_changes: '보완요청',
};

const DECISION_TONES: Record<ApprovalDecision, StatusTone> = {
  approve: 'success',
  reject: 'danger',
  request_changes: 'warning',
};

const EVENT_LABELS: Record<string, string> = {
  create: '작성',
  submit: '제출',
  decide: '결재',
  execute: '실행',
  cancel: '취소',
  reopen: '재개',
};

const TERMINAL_STATUSES: ApprovalStatus[] = ['completed', 'cancelled', 'expired'];
const RESUBMITTABLE_STATUSES: ApprovalStatus[] = ['draft', 'rejected', 'changes_requested'];
const EXECUTABLE_STATUSES: ApprovalStatus[] = ['approved', 'processing'];

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function riskBadge(type: ApprovalType) {
  const highRisk = HIGH_RISK_TYPES.includes(type);
  return (
    <StatusBadge
      label={highRisk ? '고위험' : '일반'}
      tone={highRisk ? 'danger' : 'neutral'}
      showIcon={false}
    />
  );
}

export function ApprovalsView({
  workspace,
  currentMemberId,
  canManage,
  onToast,
  onRefresh,
}: ApprovalsViewProps) {
  const [requests, setRequests] = useState<ApprovalRequest[]>([]);
  const [steps, setSteps] = useState<
    Array<{
      id: string;
      requestId: string;
      sequence: number;
      approverId: string;
      decision?: ApprovalDecision;
      comment?: string;
    }>
  >([]);
  const [events, setEvents] = useState<
    Array<{
      id: string;
      requestId: string;
      actorId: string;
      eventType: string;
      detail: string;
      createdAt: string;
    }>
  >([]);

  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | ApprovalStatus>('ALL');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // 신청 작성 폼
  const [formType, setFormType] = useState<ApprovalType>('ACCESS_GRANT');
  const [formTitle, setFormTitle] = useState('');
  const [formReason, setFormReason] = useState('');
  const [formSubjectId, setFormSubjectId] = useState(currentMemberId);

  const [decisionComments, setDecisionComments] = useState<Record<string, string>>({});
  const [executionNotes, setExecutionNotes] = useState<Record<string, string>>({});

  const loadApprovals = useCallback(async () => {
    try {
      const data = await fetchApprovals();
      setRequests(data.requests);
      setSteps(data.steps);
      setEvents(data.events);
    } catch (err) {
      onToast(errorMessage(err, '결재 목록을 불러오지 못했습니다.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  const syncAfterAction = useCallback(async () => {
    await loadApprovals();
    try {
      await onRefresh();
    } catch (err) {
      onToast(errorMessage(err, '워크스페이스를 갱신하지 못했습니다.'), 'error');
    }
  }, [loadApprovals, onRefresh, onToast]);

  useEffect(() => {
    void loadApprovals();
  }, [loadApprovals]);

  const memberName = useCallback(
    (id?: string) => workspace.members.find((m) => m.id === id)?.name ?? id ?? '-',
    [workspace.members]
  );

  // 나에게 지정된 현재 결재 단계가 대기 중인 신청
  const pendingApprovals = useMemo(
    () =>
      requests.filter(
        (r) =>
          (r.status === 'submitted' || r.status === 'reviewing') &&
          steps.some(
            (s) =>
              s.requestId === r.id &&
              s.approverId === currentMemberId &&
              s.sequence === r.currentStep &&
              !s.decision
          )
      ),
    [requests, steps, currentMemberId]
  );

  const myRequests = useMemo(() => {
    const filtered = requests.filter((r) => r.requesterId === currentMemberId);
    return statusFilter === 'ALL'
      ? filtered
      : filtered.filter((r) => r.status === statusFilter);
  }, [requests, currentMemberId, statusFilter]);

  const stepsOf = useCallback(
    (requestId: string) =>
      steps.filter((s) => s.requestId === requestId).sort((a, b) => a.sequence - b.sequence),
    [steps]
  );

  const eventsOf = useCallback(
    (requestId: string) =>
      events
        .filter((e) => e.requestId === requestId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [events]
  );

  const handleCreate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!formTitle.trim() || !formReason.trim()) {
      onToast('제목과 사유를 모두 입력해 주세요.', 'error');
      return;
    }
    setCreating(true);
    try {
      const { request } = await createApproval({
        type: formType,
        title: formTitle.trim(),
        reason: formReason.trim(),
        subjectMemberId: formSubjectId,
      });
      try {
        await submitApproval(request.id);
        onToast('신청서를 작성하고 결재에 제출했습니다.');
      } catch (submitErr) {
        onToast(
          `초안은 저장되었으나 제출에 실패했습니다: ${errorMessage(submitErr, '제출 오류')}`,
          'error'
        );
      }
      setFormTitle('');
      setFormReason('');
      setExpandedId(request.id);
      setStatusFilter('ALL');
      await syncAfterAction();
    } catch (err) {
      onToast(errorMessage(err, '신청서 작성 중 오류가 발생했습니다.'), 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleDecision = async (request: ApprovalRequest, decision: ApprovalDecision) => {
    const comment = (decisionComments[request.id] ?? '').trim();
    if (decision !== 'approve' && !comment) {
      onToast('반려·보완 요청에는 사유를 입력해 주세요.', 'error');
      return;
    }
    setBusyId(request.id);
    try {
      await decideApproval(request.id, decision, comment);
      onToast(
        decision === 'approve'
          ? '승인했습니다. 실제 적용은 실행 단계에서 증적과 함께 처리합니다.'
          : decision === 'reject'
            ? '반려했습니다.'
            : '보완을 요청했습니다.'
      );
      setDecisionComments((prev) => ({ ...prev, [request.id]: '' }));
      await syncAfterAction();
    } catch (err) {
      onToast(errorMessage(err, '결재 처리 중 오류가 발생했습니다.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitRequest = async (request: ApprovalRequest) => {
    setBusyId(request.id);
    try {
      await submitApproval(request.id);
      onToast('결재에 제출했습니다.');
      await syncAfterAction();
    } catch (err) {
      onToast(errorMessage(err, '제출 중 오류가 발생했습니다.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelRequest = async (request: ApprovalRequest) => {
    setBusyId(request.id);
    try {
      await cancelApproval(request.id);
      onToast('신청을 취소했습니다.', 'info');
      await syncAfterAction();
    } catch (err) {
      onToast(errorMessage(err, '취소 중 오류가 발생했습니다.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleExecute = async (request: ApprovalRequest) => {
    const note = (executionNotes[request.id] ?? '').trim();
    if (!note) {
      onToast('실행 증적 메모를 입력해 주세요.', 'error');
      return;
    }
    setBusyId(request.id);
    try {
      await executeApproval(request.id, note);
      onToast('실행 완료로 처리했습니다. 증적이 감사 로그에 기록됩니다.');
      setExecutionNotes((prev) => ({ ...prev, [request.id]: '' }));
      await syncAfterAction();
    } catch (err) {
      onToast(errorMessage(err, '실행 처리 중 오류가 발생했습니다.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* 헤더 */}
      <div className="bg-white rounded-xl p-5 border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            신청 작성 → 지정 결재자 승인 → 증적과 함께 실행 — 승인과 실행은 분리 기록됩니다.
          </p>
          <h1 className="text-xl font-bold text-slate-900 mt-0.5">신청·결재 센터</h1>
          <p className="text-[11px] text-slate-500 mt-1">
            대기 {pendingApprovals.length}건 · 내 신청{' '}
            {requests.filter((r) => r.requesterId === currentMemberId).length}건
          </p>
        </div>
        <button
          type="button"
          onClick={() => void syncAfterAction()}
          className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <RotateCw className="w-3.5 h-3.5 text-indigo-600" />
          새로고침
        </button>
      </div>

      {/* 1. 신청 작성 */}
      <section className="bg-white rounded-xl p-5 border border-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-100">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-indigo-600" />
              신청 작성
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              작성 즉시 결재선이 지정되어 제출됩니다(초안 상태로 남기려면 내 신청 목록에서 제출을 눌러 주세요).
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleCreate(e)} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">신청 유형</label>
            <select
              value={formType}
              onChange={(e) => setFormType(e.target.value as ApprovalType)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {APPROVAL_TYPES.map((type) => (
                <option key={type} value={type}>
                  {TYPE_LABELS[type]}
                  {HIGH_RISK_TYPES.includes(type) ? ' (고위험)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">대상 임직원</label>
            <select
              value={formSubjectId}
              onChange={(e) => setFormSubjectId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {workspace.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} · {m.dept} ({m.roleTitle})
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">제목</label>
            <input
              type="text"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              placeholder="예: CRM 시스템 조회권한 요청"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">신청 사유</label>
            <textarea
              rows={3}
              value={formReason}
              onChange={(e) => setFormReason(e.target.value)}
              placeholder="업무 필요성과 처리 범위를 구체적으로 입력해 주세요. 반려·보완 시 근거로 활용됩니다."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div className="md:col-span-2 flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            {riskBadge(formType)}
            <span className="text-[11px] text-slate-500 mr-auto">
              고위험 유형은 보안관리자 결재선으로 자동 지정됩니다.
            </span>
            <button
              type="submit"
              disabled={creating || loading}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              {creating ? '작성 중...' : '작성·제출'}
            </button>
          </div>
        </form>
      </section>

      {/* 2. 결재 대기함 */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <ClipboardList className="w-4 h-4 text-amber-600" />
              결재 대기함
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              현재 사용자에게 지정된 결재 단계 {pendingApprovals.length}건
            </p>
          </div>
        </div>

        {pendingApprovals.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
            <Inbox className="w-8 h-8 text-slate-300" />
            결재 대기인 신청이 없습니다.
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 p-5">
            {pendingApprovals.map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-indigo-200 bg-indigo-50/30 p-4 flex flex-col gap-3 min-w-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-mono text-slate-500">{r.id}</span>
                    <StatusBadge label={TYPE_LABELS[r.type]} tone="info" showIcon={false} />
                    <StatusBadge label={STATUS_LABELS[r.status]} tone={STATUS_TONES[r.status]} />
                    {riskBadge(r.type)}
                  </div>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {formatKoreaTime(r.createdAt)}
                  </span>
                </div>

                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 break-words">{r.title}</h3>
                  <p className="text-[11px] text-slate-500 mt-1">
                    신청자 {memberName(r.requesterId)} · 대상{' '}
                    {memberName(r.subjectMemberId ?? r.requesterId)} · {r.currentStep}차 결재 지정
                  </p>
                </div>

                <div className="rounded-lg bg-white border border-slate-200 p-3 text-xs text-slate-700 whitespace-pre-wrap break-words">
                  <span className="font-semibold text-slate-500">신청 사유 · </span>
                  {r.reason}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    결재 의견 (반려·보완요청 시 필수)
                  </label>
                  <textarea
                    rows={2}
                    value={decisionComments[r.id] ?? ''}
                    onChange={(e) =>
                      setDecisionComments((prev) => ({ ...prev, [r.id]: e.target.value }))
                    }
                    placeholder="결재 근거나 보완 필요 사항을 입력해 주세요."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!canManage || busyId === r.id}
                    onClick={() => void handleDecision(r, 'approve')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    승인
                  </button>
                  <button
                    type="button"
                    disabled={!canManage || busyId === r.id}
                    onClick={() => void handleDecision(r, 'reject')}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    반려
                  </button>
                  <button
                    type="button"
                    disabled={!canManage || busyId === r.id}
                    onClick={() => void handleDecision(r, 'request_changes')}
                    className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-50 disabled:opacity-50 text-amber-800 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <MessageSquareWarning className="w-3.5 h-3.5" />
                    보완요청
                  </button>
                  {busyId === r.id && (
                    <span className="text-[11px] text-slate-500 self-center">처리 중...</span>
                  )}
                </div>
                {!canManage && (
                  <p className="text-[11px] text-amber-700">
                    결재 권한이 없어 처리할 수 없습니다. 관리자에게 문의해 주세요.
                  </p>
                )}
                <p className="text-[11px] text-slate-400 border-t border-slate-100 pt-2">
                  승인 후에도 실제 권한·자산 변경은 &apos;실행&apos; 단계에서 증적과 함께 이루어집니다.
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 3. 내 신청 목록 */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <ClipboardList className="w-4 h-4 text-indigo-600" />
              내 신청 목록
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              상태별 필터 · 항목을 펼쳐 결재 단계와 이벤트 타임라인을 확인할 수 있습니다.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <label htmlFor="approval-status-filter" className="sr-only">
              상태 필터
            </label>
            <select
              id="approval-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ApprovalStatus)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700"
            >
              <option value="ALL">전체 상태</option>
              {STATUS_FILTERS.map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABELS[status]}
                </option>
              ))}
            </select>
            <span className="text-xs font-semibold text-slate-600 tabular-nums">
              {myRequests.length}건
            </span>
          </div>
        </div>

        {myRequests.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
            <Inbox className="w-8 h-8 text-slate-300" />
            해당 상태의 신청이 없습니다.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {myRequests.map((r) => {
              const expanded = expandedId === r.id;
              const rSteps = stepsOf(r.id);
              const rEvents = eventsOf(r.id);
              const canSubmit = RESUBMITTABLE_STATUSES.includes(r.status);
              const canCancel = !TERMINAL_STATUSES.includes(r.status);
              const canExecute = EXECUTABLE_STATUSES.includes(r.status);

              return (
                <div key={r.id}>
                  <button
                    type="button"
                    onClick={() => setExpandedId(expanded ? null : r.id)}
                    className="w-full text-left px-5 py-3.5 hover:bg-slate-50 flex items-start gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-mono text-slate-500">{r.id}</span>
                        <StatusBadge label={STATUS_LABELS[r.status]} tone={STATUS_TONES[r.status]} />
                        <StatusBadge label={TYPE_LABELS[r.type]} tone="info" showIcon={false} />
                        {riskBadge(r.type)}
                      </div>
                      <div className="text-xs font-bold text-slate-900 mt-1.5 break-words">
                        {r.title}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap gap-x-2">
                        <span className="tabular-nums">{formatKoreaTime(r.createdAt)}</span>
                        <span>· 대상 {memberName(r.subjectMemberId ?? r.requesterId)}</span>
                        <span>· 결재 {rSteps.filter((s) => s.decision).length}/{rSteps.length}</span>
                      </div>
                    </div>
                    {expanded ? (
                      <ChevronUp className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                    )}
                  </button>

                  {expanded && (
                    <div className="px-5 pb-5 space-y-4 bg-slate-50/60 border-t border-slate-100">
                      <div className="pt-4">
                        <div className="rounded-lg bg-white border border-slate-200 p-3 text-xs text-slate-700 whitespace-pre-wrap break-words">
                          <span className="font-semibold text-slate-500">신청 사유 · </span>
                          {r.reason}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-2">
                          신청자 {memberName(r.requesterId)} · 최종 갱신 {formatKoreaTime(r.updatedAt)}
                          {r.executedAt ? ` · 실행 ${formatKoreaTime(r.executedAt)}` : ''}
                        </p>
                        {r.executionNote && (
                          <p className="text-[11px] text-emerald-700 mt-1 break-words">
                            실행 증적 · {r.executionNote}
                          </p>
                        )}
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="rounded-lg border border-slate-200 bg-white p-3">
                          <h3 className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mb-2">
                            <ListChecks className="w-3.5 h-3.5 text-indigo-600" />
                            결재 단계
                          </h3>
                          {rSteps.length === 0 ? (
                            <p className="text-[11px] text-slate-400">
                              아직 생성된 결재 단계가 없습니다.
                            </p>
                          ) : (
                            <ol className="space-y-2">
                              {rSteps.map((s) => (
                                <li key={s.id} className="flex flex-wrap items-center gap-2 text-[11px]">
                                  <span className="w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold shrink-0">
                                    {s.sequence}
                                  </span>
                                  <span className="text-slate-700">
                                    결재자 {memberName(s.approverId)}
                                  </span>
                                  {s.decision ? (
                                    <StatusBadge
                                      label={DECISION_LABELS[s.decision]}
                                      tone={DECISION_TONES[s.decision]}
                                      showIcon={false}
                                    />
                                  ) : (
                                    <span className="text-amber-600 font-semibold">대기중</span>
                                  )}
                                  {s.comment && (
                                    <span className="w-full text-slate-500 break-words pl-7">
                                      “{s.comment}”
                                    </span>
                                  )}
                                </li>
                              ))}
                            </ol>
                          )}
                        </div>

                        <div className="rounded-lg border border-slate-200 bg-white p-3">
                          <h3 className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mb-2">
                            <History className="w-3.5 h-3.5 text-indigo-600" />
                            이벤트 타임라인
                          </h3>
                          {rEvents.length === 0 ? (
                            <p className="text-[11px] text-slate-400">기록된 이벤트가 없습니다.</p>
                          ) : (
                            <ol className="relative space-y-3 pl-4 border-l border-slate-200 ml-1">
                              {rEvents.map((ev) => (
                                <li key={ev.id} className="relative">
                                  <span className="absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full bg-indigo-400 border-2 border-white" />
                                  <div className="text-[11px] font-semibold text-slate-800 break-words">
                                    {EVENT_LABELS[ev.eventType] ?? ev.eventType}
                                    <span className="font-normal text-slate-500">
                                      {' · '}
                                      {memberName(ev.actorId)} · {formatKoreaTime(ev.createdAt)}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-600 break-words">
                                    {ev.detail}
                                  </div>
                                </li>
                              ))}
                            </ol>
                          )}
                        </div>
                      </div>

                      {/* 상태별 액션 */}
                      <div className="rounded-lg border border-indigo-200 bg-white p-3 space-y-3">
                        <h3 className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                          <ShieldAlert className="w-3.5 h-3.5 text-indigo-600" />
                          신청 관리
                        </h3>
                        <div className="flex flex-wrap gap-2">
                          {canSubmit && (
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() => void handleSubmitRequest(r)}
                              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                            >
                              <Send className="w-3.5 h-3.5" />
                              제출
                            </button>
                          )}
                          {canCancel && (
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() => void handleCancelRequest(r)}
                              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 disabled:opacity-50 text-slate-600 text-xs font-semibold flex items-center gap-1.5"
                            >
                              <Ban className="w-3.5 h-3.5" />
                              취소
                            </button>
                          )}
                          {!canSubmit && !canCancel && !canExecute && (
                            <span className="text-[11px] text-slate-400">
                              종료된 신청으로 추가 작업이 없습니다.
                            </span>
                          )}
                          {busyId === r.id && (
                            <span className="text-[11px] text-slate-500 self-center">
                              처리 중...
                            </span>
                          )}
                        </div>

                        {canExecute && (
                          <div className="space-y-2 border-t border-slate-100 pt-3">
                            <label className="block text-xs font-semibold text-slate-700">
                              실행 증적 메모 (필수)
                            </label>
                            <textarea
                              rows={2}
                              value={executionNotes[r.id] ?? ''}
                              onChange={(e) =>
                                setExecutionNotes((prev) => ({ ...prev, [r.id]: e.target.value }))
                              }
                              placeholder="예: CRM 조회권한 부여 완료 — 권한 부여 화면 캡처 첨부"
                              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                            />
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={!canManage || busyId === r.id}
                                onClick={() => void handleExecute(r)}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                실행 완료 처리
                              </button>
                              {!canManage && (
                                <span className="text-[11px] text-amber-700">
                                  실행 권한(Owner·보안관리자)이 없습니다.
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
