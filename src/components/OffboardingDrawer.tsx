import { useEffect, useState } from 'react';
import { CheckCircle2, Lock, Pencil, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import { computeDdayInfo } from '../shared/risk';
import type { TaskType, WorkspaceSnapshot } from '../shared/types';
import { StatusBadge } from './StatusBadge';

interface OffboardingDrawerProps {
  workspace: WorkspaceSnapshot;
  offboardingId: string | null;
  isAdmin: boolean;
  onClose: () => void;
  onToggleTask: (offId: string, taskId: string, completed: boolean) => Promise<void>;
  onAddTask: (offId: string, payload: { title: string; type: TaskType }) => Promise<void>;
  onUpdateTask: (
    offId: string,
    taskId: string,
    payload: { title: string; type?: TaskType }
  ) => Promise<void>;
  onDeleteTask: (offId: string, taskId: string) => Promise<void>;
  onApprove: (offId: string) => Promise<void>;
  onPrintOffboarding: () => void;
}

const TASK_META: Record<TaskType, { label: string; tone: 'danger' | 'warning' | 'info' | 'neutral' }> = {
  ACCOUNT_REVOKE: { label: '계정·권한 회수', tone: 'danger' },
  ASSET_RETURN: { label: '정보자산 반납', tone: 'warning' },
  HANDOVER: { label: '업무 인수인계', tone: 'info' },
  NDA_SIGN: { label: '보안서약 체결', tone: 'neutral' },
};

export function OffboardingDrawer({
  workspace,
  offboardingId,
  isAdmin,
  onClose,
  onToggleTask,
  onAddTask,
  onUpdateTask,
  onDeleteTask,
  onApprove,
  onPrintOffboarding,
}: OffboardingDrawerProps) {
  const [addFormOpen, setAddFormOpen] = useState(false);
  const [newTaskType, setNewTaskType] = useState<TaskType>('ACCOUNT_REVOKE');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editTaskTitle, setEditTaskTitle] = useState('');
  const [editTaskType, setEditTaskType] = useState<TaskType>('ACCOUNT_REVOKE');
  const [confirmDeleteTaskId, setConfirmDeleteTaskId] = useState<string | null>(null);

  useEffect(() => {
    setAddFormOpen(false);
    setEditingTaskId(null);
    setConfirmDeleteTaskId(null);
  }, [offboardingId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && offboardingId) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [offboardingId, onClose]);

  if (!offboardingId) return null;

  const off = workspace.offboardings.find((o) => o.id === offboardingId);
  if (!off) return null;

  const emp = workspace.members.find((m) => m.id === off.memberId);
  const doneCount = off.tasks.filter((t) => t.completed).length;
  const totalCount = off.tasks.length;
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 100;
  const isAllDone = doneCount === totalCount;
  const dday = computeDdayInfo(off.resignationDate, off.status);
  const canEditTasks = isAdmin && off.status !== '승인완료';

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    await onAddTask(off.id, { title: newTaskTitle.trim(), type: newTaskType });
    setNewTaskTitle('');
    setAddFormOpen(false);
  };

  const handleSaveTaskEdit = async (taskId: string) => {
    if (!editTaskTitle.trim()) return;
    await onUpdateTask(off.id, taskId, {
      title: editTaskTitle.trim(),
      type: editTaskType,
    });
    setEditingTaskId(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="퇴직자 보안 체크리스트"
        className="relative z-10 w-full max-w-xl bg-white border-l border-slate-200 flex flex-col h-full shadow-2xl"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div>
            <div className="text-xs font-mono text-slate-500 tabular-nums">
              {off.id} · 퇴직자 보안 체크리스트
            </div>
            <h3 className="text-lg font-bold text-slate-900 mt-0.5">
              {emp?.name ?? off.memberId} ({emp?.dept ?? '-'} · {emp?.roleTitle ?? '-'})
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between tabular-nums">
            <div className="space-y-1 text-xs text-slate-600">
              <div>
                퇴직 예정일: <strong className="text-slate-900">{off.resignationDate}</strong> ·{' '}
                {dday.label}
              </div>
              <div>
                이메일: <span className="font-mono text-slate-800">{emp?.email ?? '-'}</span>
              </div>
            </div>
            <div className="text-right">
              <div
                className={`text-2xl font-bold ${
                  isAllDone ? 'text-emerald-700' : 'text-indigo-600'
                }`}
              >
                {pct}%
              </div>
              <div className="text-[11px] text-slate-500">
                {doneCount}/{totalCount} 항목 완료
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-slate-800">
                  필수 자산 반납 및 권한 회수 항목
                </h4>
                <span className="text-[11px] text-slate-400">
                  체크 시 정보자산 대장 상태가 자동 동기화됩니다
                </span>
              </div>
              {canEditTasks && (
                <button
                  type="button"
                  onClick={() => setAddFormOpen((p) => !p)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  체크리스트 항목 추가
                </button>
              )}
            </div>

            {addFormOpen && canEditTasks && (
              <form
                onSubmit={(e) => void handleAddSubmit(e)}
                className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-2.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={newTaskType}
                    onChange={(e) => setNewTaskType(e.target.value as TaskType)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                  >
                    {Object.entries(TASK_META).map(([k, m]) => (
                      <option key={k} value={k}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    placeholder="추가할 퇴직 통제 항목명 입력..."
                    className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                  />
                </div>
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAddFormOpen(false)}
                    className="px-3 py-1 rounded-md border border-slate-200 bg-white text-xs text-slate-600"
                  >
                    취소
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1 rounded-md bg-indigo-600 text-white text-xs font-semibold"
                  >
                    항목 추가
                  </button>
                </div>
              </form>
            )}

            {off.tasks.map((t) => {
              const linkedAsset = t.linkedAssetId
                ? workspace.assets.find((a) => a.id === t.linkedAssetId)
                : null;
              const linkedShadow = t.linkedShadowItId
                ? workspace.shadowIts.find((s) => s.id === t.linkedShadowItId)
                : null;
              const meta = TASK_META[t.type];
              return (
                <div
                  key={t.id}
                  className={`flex items-start gap-3 p-3.5 rounded-xl border transition-colors ${
                    t.completed
                      ? 'bg-emerald-50/50 border-emerald-200'
                      : 'bg-white border-slate-200 hover:border-indigo-300'
                  }`}
                >
                  <input
                    type="checkbox"
                    aria-label={t.title}
                    checked={t.completed}
                    disabled={off.status === '승인완료'}
                    onChange={() => void onToggleTask(off.id, t.id, !t.completed)}
                    className="mt-0.5 w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <StatusBadge label={meta.label} tone={meta.tone} showIcon={false} />
                      {linkedAsset && (
                        <span className="text-[11px] font-mono text-slate-600 tabular-nums">
                          연동 {linkedAsset.id} ({linkedAsset.status})
                        </span>
                      )}
                      {linkedShadow && (
                        <span className="text-[11px] font-mono text-rose-700 tabular-nums">
                          섀도우IT {linkedShadow.id} ({linkedShadow.status})
                        </span>
                      )}
                    </div>

                    {editingTaskId === t.id ? (
                      <div className="space-y-2 pt-1">
                        <div className="flex flex-col sm:flex-row gap-1.5">
                          <select
                            value={editTaskType}
                            onChange={(e) => setEditTaskType(e.target.value as TaskType)}
                            className="px-2 py-1 rounded border border-indigo-300 text-xs bg-white"
                          >
                            {Object.entries(TASK_META).map(([k, m]) => (
                              <option key={k} value={k}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={editTaskTitle}
                            onChange={(e) => setEditTaskTitle(e.target.value)}
                            className="flex-1 px-2.5 py-1 rounded border border-indigo-300 text-xs"
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleSaveTaskEdit(t.id)}
                            className="px-2.5 py-1 rounded bg-indigo-600 text-white text-[11px] font-semibold"
                          >
                            저장
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTaskId(null)}
                            className="px-2.5 py-1 rounded border border-slate-200 text-[11px] text-slate-600"
                          >
                            취소
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        className={`text-xs font-semibold ${
                          t.completed ? 'line-through text-slate-400' : 'text-slate-900'
                        }`}
                      >
                        {t.title}
                      </div>
                    )}
                  </div>

                  {canEditTasks && editingTaskId !== t.id && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTaskId(t.id);
                          setEditTaskTitle(t.title);
                          setEditTaskType(t.type);
                        }}
                        title="항목 수정"
                        className="p-1 rounded border border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      {off.tasks.length > 1 &&
                        (confirmDeleteTaskId === t.id ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                void onDeleteTask(off.id, t.id);
                                setConfirmDeleteTaskId(null);
                              }}
                              className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-semibold"
                            >
                              확인
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTaskId(null)}
                              className="px-1.5 py-0.5 rounded border border-slate-200 text-[10px] text-slate-600"
                            >
                              취소
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTaskId(t.id)}
                            title="항목 삭제"
                            className="p-1 rounded border border-rose-200 text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Security Lock Notice */}
          <div
            className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
              isAllDone
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            {isAllDone ? (
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
            ) : (
              <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            )}
            <div className="space-y-1">
              {isAllDone ? (
                <div>
                  <strong>보안 통제 검증 완료:</strong> 모든 자산 반납과 계정 회수가 완료되어 최종 퇴직 승인이 가능합니다.
                </div>
              ) : (
                <div>
                  <strong>보안 승인 잠금 활성 (A7 서버 통제):</strong> 미반납 자산이나 미회수 계정이 남아 있는 동안 서버에서 최종 퇴직 승인이 차단(HTTP 422)되며 차단 시도는 감사 체인에 기록됩니다.
                </div>
              )}
              <div className="text-[11px] opacity-85 tabular-nums">
                누적 서버 승인 차단 실증: <strong>{off.blockedAttempts ?? 0}회</strong>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {off.status === '승인완료' ? (
            <>
              <div className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>최종 승인 완료 ({off.approvedBy})</span>
              </div>
              <button
                type="button"
                onClick={onPrintOffboarding}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0"
              >
                퇴직 보안점검 확인서 출력
              </button>
            </>
          ) : (
            <>
              <div className="text-xs text-slate-600 tabular-nums">
                잔여 미완료 항목: <strong className="text-slate-900">{totalCount - doneCount}건</strong>
              </div>
              <button
                type="button"
                onClick={() => void onApprove(off.id)}
                className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  isAllDone
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-200'
                }`}
              >
                {isAllDone ? <CheckCircle2 className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                {isAllDone ? '최종 퇴직 승인 (결재)' : '최종 퇴직 승인 시도 (차단 검증)'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
