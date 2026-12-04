import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  ClipboardCheck,
  History,
  KeyRound,
  Loader2,
  PackageCheck,
  PackageMinus,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  createAccount,
  createAssetAssignment,
  fetchAccounts,
  fetchAssetAssignments,
  reviewAccount,
  updateAccountStatus,
} from '../lib/api';
import type {
  AccountStatus,
  AssetAssignment,
  AssetAssignmentAction,
  EmployeeAccount,
  WorkspaceSnapshot,
} from '../shared/types';
import { StatusBadge, type StatusTone } from './StatusBadge';

type ToastTone = 'success' | 'warning' | 'error' | 'info';

export interface LifecycleViewProps {
  workspace: WorkspaceSnapshot;
  canManage: boolean;
  onToast: (message: string, tone?: ToastTone) => void;
  onRefresh: () => Promise<void>;
}

const ACCOUNT_STATUSES: AccountStatus[] = ['ACTIVE', 'SUSPENDED', 'REVOKED', 'PENDING'];

// 서버(/api/accounts)와 동일한 금지 규칙. 비밀값은 계정명 메타데이터에 남기지 않는다.
const FORBIDDEN_USERNAME = /password|secret|token|apikey|include/i;

const ACTION_LABEL: Record<AssetAssignmentAction, string> = {
  ASSIGN: '지급',
  RETURN: '반납',
  TRANSFER: '이동',
  DISPOSE: '폐기',
};

const ACTION_TONE: Record<AssetAssignmentAction, StatusTone> = {
  ASSIGN: 'success',
  RETURN: 'warning',
  TRANSFER: 'info',
  DISPOSE: 'danger',
};

const STATUS_TONE: Record<AccountStatus, StatusTone> = {
  ACTIVE: 'success',
  SUSPENDED: 'warning',
  REVOKED: 'danger',
  PENDING: 'neutral',
};

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : '요청 처리 중 오류가 발생했습니다.';
}

function dateOnly(value?: string): string {
  return value ? value.slice(0, 10) : '—';
}

function dateTime(value: string): string {
  return value ? value.slice(0, 16).replace('T', ' ') : '—';
}

export function LifecycleView({
  workspace,
  canManage,
  onToast,
  onRefresh,
}: LifecycleViewProps) {
  const [accounts, setAccounts] = useState<EmployeeAccount[]>([]);
  const [statusDrafts, setStatusDrafts] = useState<
    Record<string, { status: AccountStatus; note: string }>
  >({});
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [reviewDays, setReviewDays] = useState(180);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [newMemberId, setNewMemberId] = useState('');
  const [newProvider, setNewProvider] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPrivilege, setNewPrivilege] = useState('reader');
  const [newReviewDays, setNewReviewDays] = useState(180);
  const [newNote, setNewNote] = useState('');

  const [assetId, setAssetId] = useState('');
  const [assignments, setAssignments] = useState<AssetAssignment[]>([]);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [assignMemberId, setAssignMemberId] = useState('');
  const [assignNote, setAssignNote] = useState('');
  const [approvalRequestId, setApprovalRequestId] = useState('');

  const today = new Date().toISOString().slice(0, 10);
  const memberName = (id: string | null | undefined) =>
    id ? workspace.members.find((m) => m.id === id)?.name ?? id : '미지정';

  const applyAccounts = useCallback((list: EmployeeAccount[]) => {
    setAccounts(list);
    setStatusDrafts((prev) => {
      const next: Record<string, { status: AccountStatus; note: string }> = {};
      for (const acc of list) {
        const existing = prev[acc.id];
        next[acc.id] =
          existing && existing.status === acc.status
            ? existing
            : { status: acc.status, note: '' };
      }
      return next;
    });
  }, []);

  const reloadAccounts = useCallback(async () => {
    const res = await fetchAccounts();
    applyAccounts(res.accounts);
  }, [applyAccounts]);

  const loadHistory = useCallback(
    async (id: string) => {
      if (!id) {
        setAssignments([]);
        return;
      }
      setHistoryBusy(true);
      try {
        const res = await fetchAssetAssignments(id);
        setAssignments(res.assignments);
      } catch (err) {
        onToast(errorMessage(err), 'error');
      } finally {
        setHistoryBusy(false);
      }
    },
    [onToast]
  );

  // 최초 마운트 시 계정 목록 조회
  useEffect(() => {
    void reloadAccounts().catch((err) => onToast(errorMessage(err), 'error'));
  }, [onToast, reloadAccounts]);

  const draftFor = (acc: EmployeeAccount) =>
    statusDrafts[acc.id] ?? { status: acc.status, note: '' };

  const patchDraft = (
    id: string,
    status: AccountStatus,
    patch: Partial<{ status: AccountStatus; note: string }>
  ) => {
    setStatusDrafts((prev) => {
      const current = prev[id] ?? { status, note: '' };
      return { ...prev, [id]: { ...current, ...patch } };
    });
  };

  const refreshWorkspace = async () => {
    await reloadAccounts();
    await onRefresh();
  };

  const handleCreateAccount = async () => {
    if (!newMemberId || !newProvider.trim() || !newUsername.trim()) {
      onToast('임직원, 공급자, 계정명을 모두 입력해 주세요.', 'warning');
      return;
    }
    if (FORBIDDEN_USERNAME.test(newUsername.trim())) {
      onToast('계정명에 password / secret / token / apikey / include 같은 비밀값은 사용할 수 없습니다.', 'error');
      return;
    }
    setBusyKey('create');
    try {
      const res = await createAccount({
        memberId: newMemberId,
        provider: newProvider.trim(),
        username: newUsername.trim(),
        privilege: newPrivilege.trim() || 'reader',
        reviewDays: newReviewDays,
        note: newNote.trim() || undefined,
      });
      onToast(`계정 ${res.account.provider}/${res.account.username}이(가) 발급되었습니다.`);
      setNewMemberId('');
      setNewProvider('');
      setNewUsername('');
      setNewPrivilege('reader');
      setNewReviewDays(180);
      setNewNote('');
      await refreshWorkspace();
    } catch (err) {
      onToast(errorMessage(err), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleChangeStatus = async (acc: EmployeeAccount) => {
    const draft = draftFor(acc);
    if (draft.status === acc.status) {
      onToast('변경할 상태를 선택해 주세요.', 'warning');
      return;
    }
    if (draft.status === 'REVOKED' && !draft.note.trim()) {
      onToast('계정 회수(REVOKED)에는 증적 메모가 필요합니다.', 'error');
      return;
    }
    setBusyKey(acc.id);
    try {
      await updateAccountStatus(acc.id, draft.status, draft.note.trim() || undefined);
      onToast(`${acc.provider}/${acc.username} 상태가 ${draft.status}(으)로 변경되었습니다.`);
      setStatusDrafts((prev) => ({
        ...prev,
        [acc.id]: { status: draft.status, note: '' },
      }));
      // 상태 변경 후 재조회 + 상위 워크스페이스 동기화
      await refreshWorkspace();
    } catch (err) {
      onToast(errorMessage(err), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const openReview = (acc: EmployeeAccount) => {
    if (reviewingId === acc.id) {
      setReviewingId(null);
      return;
    }
    setReviewingId(acc.id);
    setReviewNote('');
    setReviewDays(180);
  };

  const handleReview = async (acc: EmployeeAccount) => {
    if (!reviewNote.trim()) {
      onToast('정기 검토 결과 메모가 필요합니다.', 'error');
      return;
    }
    setBusyKey(acc.id);
    try {
      await reviewAccount(acc.id, reviewNote.trim(), reviewDays);
      onToast(`${acc.provider}/${acc.username} 정기 검토가 완료되었습니다. 다음 검토일이 갱신되었습니다.`);
      setReviewingId(null);
      setReviewNote('');
      setReviewDays(180);
      await refreshWorkspace();
    } catch (err) {
      onToast(errorMessage(err), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAssetSelect = (id: string) => {
    setAssetId(id);
    setAssignments([]);
    if (id) void loadHistory(id);
  };

  const handleAssignment = async (action: AssetAssignmentAction) => {
    if (!assetId) {
      onToast('자산을 먼저 선택해 주세요.', 'warning');
      return;
    }
    if (!assignNote.trim()) {
      onToast('배정·회수 증적 메모가 필요합니다.', 'error');
      return;
    }
    if ((action === 'ASSIGN' || action === 'TRANSFER') && !assignMemberId) {
      onToast('지급 대상 임직원을 선택해 주세요.', 'warning');
      return;
    }
    const key = `asset-${action}`;
    setBusyKey(key);
    try {
      await createAssetAssignment(assetId, {
        action,
        memberId: action === 'ASSIGN' ? assignMemberId : undefined,
        note: assignNote.trim(),
        approvalRequestId: approvalRequestId.trim() || undefined,
      });
      onToast(`자산 ${ACTION_LABEL[action]} 이력이 기록되었습니다.`);
      setAssignNote('');
      setAssignMemberId('');
      setApprovalRequestId('');
      await loadHistory(assetId);
      await onRefresh();
    } catch (err) {
      onToast(errorMessage(err), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const selectedAsset = workspace.assets.find((a) => a.id === assetId) ?? null;
  const overdueCount = accounts.filter(
    (a) => Boolean(a.reviewDueAt) && a.reviewDueAt! < today
  ).length;
  const activeCount = accounts.filter((a) => a.status === 'ACTIVE').length;

  const inputClass =
    'w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-indigo-500 disabled:bg-slate-100 disabled:text-slate-400';
  const labelClass = 'flex flex-col gap-1 text-[11px] font-semibold text-slate-600';

  return (
    <div className="space-y-6">
      {/* 헤더 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            자산 · 계정 생명주기
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            계정 발급·상태 변경·정기 검토와 자산 지급·회수 이력을 증적 중심으로 관리합니다.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0 text-[11px] font-semibold">
          <span className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700">
            계정 전체 {accounts.length}건 · 활성 {activeCount}건
          </span>
          <span
            className={`px-2.5 py-1.5 rounded-lg ${
              overdueCount > 0
                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
            }`}
          >
            검토 기한 초과 {overdueCount}건
          </span>
          <button
            type="button"
            onClick={() => void reloadAccounts().catch((err) => onToast(errorMessage(err), 'error'))}
            className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            계정 새로고침
          </button>
        </div>
      </div>

      {!canManage && (
        <div className="flex items-start gap-2 px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            조회 권한만 있습니다. 계정 발급·상태 변경·자산 배정/회수는 Owner 또는 보안관리자만 수행할 수 있습니다.
          </span>
        </div>
      )}

      {/* 1. 계정 생명주기 */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center gap-2">
          <KeyRound className="w-4 h-4 text-indigo-600" />
          <h2 className="text-sm font-bold text-slate-900">1. 계정 생명주기</h2>
          <span className="text-[11px] text-slate-500">
            발급 → 상태 통제 → 정기 재검토까지 감사 추적 가능하게 기록합니다.
          </span>
        </div>

        {canManage && (
          <div className="p-4 bg-slate-50/70 border-b border-slate-200 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <label className={labelClass}>
                임직원
                <select
                  value={newMemberId}
                  onChange={(e) => setNewMemberId(e.target.value)}
                  className={inputClass}
                >
                  <option value="">임직원 선택</option>
                  {workspace.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.dept}) · {m.status}
                    </option>
                  ))}
                </select>
              </label>
              <label className={labelClass}>
                Provider
                <input
                  type="text"
                  value={newProvider}
                  onChange={(e) => setNewProvider(e.target.value)}
                  placeholder="SSO, Google Workspace, AWS ..."
                  className={inputClass}
                />
              </label>
              <label className={labelClass}>
                계정명 (username)
                <input
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="예: hong.gildong"
                  className={inputClass}
                />
              </label>
              <label className={labelClass}>
                권한 (privilege)
                <input
                  type="text"
                  value={newPrivilege}
                  onChange={(e) => setNewPrivilege(e.target.value)}
                  placeholder="reader, admin, auditor ..."
                  className={inputClass}
                />
              </label>
              <label className={labelClass}>
                검토주기 (일)
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={newReviewDays}
                  onChange={(e) => setNewReviewDays(Number(e.target.value))}
                  className={inputClass}
                />
              </label>
              <label className={labelClass}>
                발급 증적 메모 (선택)
                <input
                  type="text"
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder="발급 사유·승인 근거"
                  className={inputClass}
                />
              </label>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start gap-1.5 text-[11px] text-rose-700">
                <ShieldAlert className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <span>
                  계정명에 password / secret / token / apikey 문자열을 포함(include)해서는 안 됩니다.
                  비밀값 유출 방지를 위해 서버에서도 차단됩니다.
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleCreateAccount()}
                disabled={busyKey === 'create'}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {busyKey === 'create' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                계정 발급
              </button>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[980px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                <th className="py-3 px-4">임직원</th>
                <th className="py-3 px-4">Provider</th>
                <th className="py-3 px-4">계정명</th>
                <th className="py-3 px-4">권한</th>
                <th className="py-3 px-4">상태</th>
                <th className="py-3 px-4">최근 검토</th>
                <th className="py-3 px-4">다음 검토일</th>
                <th className="py-3 px-4">관리</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {accounts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    등록된 계정이 없습니다. 계정 발급 후 정기 검토 기한을 관리하세요.
                  </td>
                </tr>
              ) : (
                accounts.map((acc) => {
                  const draft = draftFor(acc);
                  const overdue = Boolean(acc.reviewDueAt) && acc.reviewDueAt! < today;
                  const busy = busyKey === acc.id;
                  return (
                    <tr
                      key={acc.id}
                      className={`transition-colors ${overdue ? 'bg-rose-50/60 hover:bg-rose-50' : 'hover:bg-slate-50/80'}`}
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{memberName(acc.memberId)}</div>
                        <div className="text-[11px] text-slate-400 font-mono">{acc.memberId}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">{acc.provider}</td>
                      <td className="py-3 px-4 font-mono text-slate-800 whitespace-nowrap">
                        {acc.username}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">
                          {acc.privilege || 'reader'}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusBadge label={acc.status} tone={STATUS_TONE[acc.status]} showIcon={false} />
                      </td>
                      <td className="py-3 px-4 text-slate-500 tabular-nums whitespace-nowrap">
                        {dateOnly(acc.lastReviewedAt)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div
                          className={`flex items-center gap-1 tabular-nums font-semibold ${
                            overdue ? 'text-rose-700' : 'text-slate-700'
                          }`}
                        >
                          <CalendarClock className="w-3.5 h-3.5" />
                          {dateOnly(acc.reviewDueAt)}
                          {overdue && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold inline-flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              기한 초과
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        {canManage ? (
                          <div className="flex flex-col gap-1.5 min-w-[230px]">
                            <div className="flex items-center gap-1.5">
                              <select
                                aria-label={`${acc.username} 상태 변경`}
                                value={draft.status}
                                onChange={(e) =>
                                  patchDraft(acc.id, draft.status, {
                                    status: e.target.value as AccountStatus,
                                  })
                                }
                                className="px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] text-slate-700"
                              >
                                {ACCOUNT_STATUSES.map((s) => (
                                  <option key={s} value={s}>
                                    {s}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => void handleChangeStatus(acc)}
                                disabled={busy || draft.status === acc.status}
                                className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-[11px] font-semibold whitespace-nowrap"
                              >
                                {busy ? '처리중' : '상태 변경'}
                              </button>
                            </div>
                            <input
                              type="text"
                              value={draft.note}
                              onChange={(e) => patchDraft(acc.id, draft.status, { note: e.target.value })}
                              placeholder="상태 변경 증적 메모 (회수 시 필수)"
                              className="w-full px-2 py-1 rounded-md border border-slate-200 text-[11px] focus:outline-none focus:border-indigo-500"
                            />
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openReview(acc)}
                                className="px-2 py-1 rounded-md border border-indigo-200 hover:bg-indigo-50 text-indigo-700 text-[11px] font-semibold inline-flex items-center gap-1"
                              >
                                <ClipboardCheck className="w-3 h-3" />
                                정기 검토
                              </button>
                              {acc.note && (
                                <span className="text-[10px] text-slate-400 truncate max-w-[140px]" title={acc.note}>
                                  최근 메모: {acc.note}
                                </span>
                              )}
                            </div>
                            {reviewingId === acc.id && (
                              <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-2 space-y-1.5">
                                <textarea
                                  value={reviewNote}
                                  onChange={(e) => setReviewNote(e.target.value)}
                                  placeholder="검토 결과 메모 (필수)"
                                  rows={2}
                                  className="w-full px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] focus:outline-none focus:border-indigo-500 resize-y"
                                />
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <label className="flex items-center gap-1 text-[10px] text-slate-600">
                                    검토주기
                                    <input
                                      type="number"
                                      min={1}
                                      max={365}
                                      value={reviewDays}
                                      onChange={(e) => setReviewDays(Number(e.target.value))}
                                      className="w-16 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-[11px]"
                                    />
                                    일
                                  </label>
                                  <button
                                    type="button"
                                    onClick={() => void handleReview(acc)}
                                    disabled={busy}
                                    className="px-2 py-1 rounded-md bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-[11px] font-semibold"
                                  >
                                    검토 완료
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setReviewingId(null)}
                                    className="px-2 py-1 rounded-md border border-slate-200 text-slate-600 text-[11px]"
                                  >
                                    취소
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">조회 전용</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500">
          검토 기한이 지난 계정은 빨간색으로 표시됩니다. 정기 검토 완료 시 검토일과 다음 검토일이 함께 갱신되며 감사 로그에 기록됩니다.
        </div>
      </section>

      {/* 2. 자산 배정 / 회수 */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center gap-2">
          <PackageCheck className="w-4 h-4 text-emerald-600" />
          <h2 className="text-sm font-bold text-slate-900">2. 자산 배정 / 회수</h2>
          <span className="text-[11px] text-slate-500">
            지급·반납·폐기 이력을 추가 전용으로 기록하고 결재와 연결합니다.
          </span>
        </div>

        <div className="p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <label className={labelClass}>
              자산 선택
              <select
                value={assetId}
                onChange={(e) => handleAssetSelect(e.target.value)}
                className={inputClass}
              >
                <option value="">자산 선택</option>
                {workspace.assets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.id}) · {a.status}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelClass}>
              대상 임직원 (지급 시 필수)
              <select
                value={assignMemberId}
                onChange={(e) => setAssignMemberId(e.target.value)}
                disabled={!canManage}
                className={inputClass}
              >
                <option value="">임직원 선택</option>
                {workspace.members
                  .filter((m) => m.status === '재직중')
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.dept})
                    </option>
                  ))}
              </select>
            </label>
            <label className={labelClass}>
              승인 요청 ID (선택)
              <input
                type="text"
                value={approvalRequestId}
                onChange={(e) => setApprovalRequestId(e.target.value)}
                placeholder="예: APR-... (실행 완료된 결재)"
                disabled={!canManage}
                className={inputClass}
              />
            </label>
          </div>

          {selectedAsset && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
              <span className="font-semibold text-slate-900">{selectedAsset.name}</span>
              <span className="font-mono">{selectedAsset.id}</span>
              <StatusBadge label={selectedAsset.status} tone="info" showIcon={false} />
              <span>현재 소유자: {memberName(selectedAsset.ownerId)}</span>
            </div>
          )}

          <label className={`${labelClass} max-w-2xl`}>
            증적 메모 (필수)
            <textarea
              value={assignNote}
              onChange={(e) => setAssignNote(e.target.value)}
              rows={2}
              placeholder="지급 사유, 반납 사유, 폐기 사유 등 감사 증적을 입력하세요."
              disabled={!canManage}
              className={`${inputClass} resize-y`}
            />
          </label>

          {canManage && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleAssignment('ASSIGN')}
                disabled={!assetId || busyKey !== null}
                className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <PackageCheck className="w-3.5 h-3.5" />
                {busyKey === 'asset-ASSIGN' ? '처리중' : '지급'}
              </button>
              <button
                type="button"
                onClick={() => void handleAssignment('RETURN')}
                disabled={!assetId || busyKey !== null}
                className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <PackageMinus className="w-3.5 h-3.5" />
                {busyKey === 'asset-RETURN' ? '처리중' : '반납'}
              </button>
              <button
                type="button"
                onClick={() => void handleAssignment('DISPOSE')}
                disabled={!assetId || busyKey !== null}
                className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {busyKey === 'asset-DISPOSE' ? '처리중' : '폐기'}
              </button>
              {assetId && (
                <button
                  type="button"
                  onClick={() => void loadHistory(assetId)}
                  disabled={historyBusy}
                  className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${historyBusy ? 'animate-spin' : ''}`} />
                  이력 새로고침
                </button>
              )}
              <span className="text-[11px] text-slate-500">
                반납·폐기는 현재 소유자를 해제합니다. 승인 요청 ID는 실행 완료된 결재만 연결할 수 있습니다.
              </span>
            </div>
          )}
        </div>

        {/* 배정 이력 */}
        <div className="border-t border-slate-200">
          <div className="px-4 py-2.5 bg-slate-50 flex items-center gap-2">
            <History className="w-3.5 h-3.5 text-slate-500" />
            <h3 className="text-xs font-bold text-slate-700">자산 배정 이력</h3>
            <span className="text-[11px] text-slate-500">
              {assetId ? `${assignments.length}건` : '자산을 선택하면 조회됩니다.'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[720px]">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                  <th className="py-2.5 px-4">일시</th>
                  <th className="py-2.5 px-4">유형</th>
                  <th className="py-2.5 px-4">대상 임직원</th>
                  <th className="py-2.5 px-4">증적 메모</th>
                  <th className="py-2.5 px-4">결재 ID</th>
                  <th className="py-2.5 px-4">실행자</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {assignments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      {assetId ? '배정 이력이 없습니다.' : '자산을 선택해 주세요.'}
                    </td>
                  </tr>
                ) : (
                  assignments.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-4 text-slate-500 tabular-nums whitespace-nowrap">
                        {dateTime(item.at)}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <StatusBadge
                          label={ACTION_LABEL[item.action]}
                          tone={ACTION_TONE[item.action]}
                          showIcon={false}
                        />
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                        {memberName(item.memberId)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 max-w-xs truncate" title={item.note}>
                        {item.note || '—'}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {item.approvalRequestId || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                        {memberName(item.actorId)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
