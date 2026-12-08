import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  Ban,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Loader2,
  Pencil,
  Plus,
  Save,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import {
  cancelChecklistInstance,
  createChecklistInstance,
  createChecklistTemplate,
  createChecklistTemplateItem,
  deleteChecklistTemplate,
  deleteChecklistTemplateItem,
  fetchChecklistInstances,
  fetchChecklistTemplates,
  updateChecklistTask,
  updateChecklistTemplate,
  updateChecklistTemplateItem,
} from '../lib/api';
import type {
  ChecklistCategory,
  ChecklistInstance,
  ChecklistTask,
  ChecklistTaskStatus,
  ChecklistTemplate,
  ChecklistTemplateItem,
  RbacRole,
  WorkspaceSnapshot,
} from '../shared/types';
import { StatusBadge } from './StatusBadge';
import type { ToastMessage } from './StatusBadge';

export interface ChecklistsViewProps {
  workspace: WorkspaceSnapshot;
  currentMemberId: string;
  canManage: boolean;
  onToast: (msg: string, tone?: ToastMessage['tone']) => void;
  onRefresh: () => Promise<void>;
}

interface TaskDraft {
  status: ChecklistTaskStatus;
  assigneeId: string;
  dueDate: string;
  evidenceNote: string;
}

interface RemoteTemplates {
  templates: ChecklistTemplate[];
  items: ChecklistTemplateItem[];
}

interface RemoteInstances {
  instances: ChecklistInstance[];
  tasks: ChecklistTask[];
}

const CATEGORY_LABELS: Record<ChecklistCategory, string> = {
  ONBOARD: '입사',
  TRANSFER: '이동',
  PERIODIC: '정기',
  OFFBOARD: '퇴직',
};
const CATEGORY_ORDER: ChecklistCategory[] = ['ONBOARD', 'TRANSFER', 'PERIODIC', 'OFFBOARD'];
const TASK_STATUSES: ChecklistTaskStatus[] = ['미착수', '진행중', '완료', '해당없음', '예외승인'];
const CLOSED_TASK_STATUSES: ChecklistTaskStatus[] = ['완료', '해당없음', '예외승인'];

const INSTANCE_TONE: Record<
  ChecklistInstance['status'],
  'info' | 'success' | 'neutral'
> = {
  진행중: 'info',
  완료: 'success',
  취소: 'neutral',
};

const TASK_STATUS_TONE: Record<ChecklistTaskStatus, 'neutral' | 'info' | 'success' | 'warning'> = {
  미착수: 'neutral',
  진행중: 'info',
  완료: 'success',
  해당없음: 'neutral',
  예외승인: 'warning',
};

function toDraft(task: ChecklistTask): TaskDraft {
  return {
    status: task.status,
    assigneeId: task.assigneeId ?? '',
    dueDate: task.dueDate ?? '',
    evidenceNote: task.evidenceNote ?? '',
  };
}

function isDirty(task: ChecklistTask, draft: TaskDraft): boolean {
  const base = toDraft(task);
  return (
    base.status !== draft.status ||
    base.assigneeId !== draft.assigneeId ||
    base.dueDate !== draft.dueDate ||
    base.evidenceNote !== draft.evidenceNote
  );
}

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function isOverdue(draft: TaskDraft, today: string): boolean {
  return Boolean(
    draft.dueDate && draft.dueDate < today && !CLOSED_TASK_STATUSES.includes(draft.status)
  );
}

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : '요청 처리 중 오류가 발생했습니다.';
}

function buildDrafts(tasks: ChecklistTask[]): Record<string, TaskDraft> {
  return Object.fromEntries(tasks.map((task) => [task.id, toDraft(task)]));
}

export function ChecklistsView({
  workspace,
  currentMemberId,
  canManage,
  onToast,
  onRefresh,
}: ChecklistsViewProps) {
  // API 응답은 로컬 state에 보관하고, 임직원·템플릿 기준값은 workspace와 병행해 사용한다.
  const [remoteTemplates, setRemoteTemplates] = useState<RemoteTemplates | null>(null);
  const [remoteInstances, setRemoteInstances] = useState<RemoteInstances | null>(null);
  const [loading, setLoading] = useState(true);

  const templates = remoteTemplates?.templates ?? workspace.checklistTemplates;
  const templateItems = remoteTemplates?.items ?? workspace.checklistTemplateItems;
  const instances = remoteInstances?.instances ?? workspace.checklistInstances;
  const tasks = remoteInstances?.tasks ?? workspace.checklistTasks;

  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState(
    currentMemberId || workspace.members[0]?.id || ''
  );
  const [creating, setCreating] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, TaskDraft>>(() =>
    buildDrafts(workspace.checklistTasks)
  );
  const [savingTaskId, setSavingTaskId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);

  // ── 템플릿 관리(관리자 또는 위임받은 보안관리자) ──
  const [manageOpen, setManageOpen] = useState(false);
  const [managing, setManaging] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState('');
  const [newTemplateCategory, setNewTemplateCategory] = useState<ChecklistCategory>('ONBOARD');
  const [newItemTitles, setNewItemTitles] = useState<Record<string, string>>({});
  const [editingItem, setEditingItem] = useState<{
    id: string;
    title: string;
    description: string;
    dueDays: number;
    role: RbacRole;
  } | null>(null);

  // 최초 마운트 시 1회 로드
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [templateRes, instanceRes] = await Promise.all([
          fetchChecklistTemplates(),
          fetchChecklistInstances(),
        ]);
        if (!active) return;
        setRemoteTemplates(templateRes);
        setRemoteInstances(instanceRes);
        setDrafts(buildDrafts(instanceRes.tasks));
      } catch (err) {
        if (active) onToast(errorMessage(err), 'error');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const enabledTemplates = useMemo(() => templates.filter((t) => t.enabled), [templates]);
  const groupedTemplates = useMemo(
    () =>
      CATEGORY_ORDER.map((category) => ({
        category,
        list: enabledTemplates.filter((t) => t.category === category),
      })).filter((group) => group.list.length > 0),
    [enabledTemplates]
  );
  const otherTemplates = useMemo(
    () => enabledTemplates.filter((t) => !CATEGORY_ORDER.includes(t.category)),
    [enabledTemplates]
  );

  const selectedTemplate =
    enabledTemplates.find((t) => t.id === selectedTemplateId) ?? enabledTemplates[0];
  const selectedMember =
    workspace.members.find((m) => m.id === selectedMemberId) ?? workspace.members[0];
  const today = todayIso();

  const memberLabel = (id?: string) => {
    if (!id) return '미지정';
    const member = workspace.members.find((m) => m.id === id);
    return member ? `${member.name} (${member.dept})` : id;
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!canManage || creating || !selectedTemplate || !selectedMember) return;
    setCreating(true);
    try {
      const res = await createChecklistInstance({
        templateId: selectedTemplate.id,
        memberId: selectedMember.id,
      });
      const base = remoteInstances ?? {
        instances: workspace.checklistInstances,
        tasks: workspace.checklistTasks,
      };
      setRemoteInstances({
        instances: [res.instance, ...base.instances],
        tasks: [...base.tasks, ...res.tasks],
      });
      setDrafts((prev) => ({ ...prev, ...buildDrafts(res.tasks) }));
      setExpandedIds((prev) => ({ ...prev, [res.instance.id]: true }));
      onToast(
        `'${selectedTemplate.name}' 실행건이 생성되었습니다. (태스크 ${res.tasks.length}개)`,
        'success'
      );
      await onRefresh();
    } catch (err) {
      onToast(errorMessage(err), 'error');
    } finally {
      setCreating(false);
    }
  };

  // 템플릿 관리 공통 실행: API 호출 → 템플릿 재조회 → 워크스페이스 동기화
  const runManage = async (action: () => Promise<void>) => {
    setManaging(true);
    try {
      await action();
      setRemoteTemplates(await fetchChecklistTemplates());
      await onRefresh();
    } catch (err) {
      onToast(errorMessage(err), 'error');
    } finally {
      setManaging(false);
    }
  };

  const handleCreateTemplate = () => {
    if (!newTemplateName.trim()) {
      onToast('템플릿명을 입력해 주세요.', 'warning');
      return;
    }
    void runManage(async () => {
      await createChecklistTemplate({
        name: newTemplateName.trim(),
        category: newTemplateCategory,
        description: '',
      });
      setNewTemplateName('');
      onToast('체크리스트 템플릿을 추가했습니다.');
    });
  };

  const handleToggleTemplate = (template: ChecklistTemplate) => {
    void runManage(async () => {
      await updateChecklistTemplate(template.id, { enabled: !template.enabled });
      onToast(`'${template.name}' 템플릿을 ${template.enabled ? '비활성' : '활성'}화했습니다.`);
    });
  };

  const handleDeleteTemplate = (template: ChecklistTemplate) => {
    if (!window.confirm(`'${template.name}' 템플릿과 소속 항목을 삭제할까요?`)) return;
    void runManage(async () => {
      await deleteChecklistTemplate(template.id);
      onToast('템플릿을 삭제했습니다.', 'info');
    });
  };

  const handleAddItem = (templateId: string) => {
    const title = (newItemTitles[templateId] ?? '').trim();
    if (!title) {
      onToast('추가할 항목 제목을 입력해 주세요.', 'warning');
      return;
    }
    void runManage(async () => {
      await createChecklistTemplateItem(templateId, {
        title,
        dueDays: 7,
        defaultAssigneeRole: 'SECURITY_ADMIN',
      });
      setNewItemTitles((prev) => ({ ...prev, [templateId]: '' }));
      onToast('점검 항목을 추가했습니다.');
    });
  };

  const handleSaveItem = () => {
    if (!editingItem) return;
    void runManage(async () => {
      await updateChecklistTemplateItem(editingItem.id, {
        title: editingItem.title,
        description: editingItem.description,
        dueDays: editingItem.dueDays,
        defaultAssigneeRole: editingItem.role,
      });
      setEditingItem(null);
      onToast('점검 항목을 수정했습니다.');
    });
  };

  const handleDeleteItem = (item: ChecklistTemplateItem) => {
    if (!window.confirm(`항목 '${item.title}'을(를) 삭제할까요?`)) return;
    void runManage(async () => {
      await deleteChecklistTemplateItem(item.id);
      onToast('점검 항목을 삭제했습니다.', 'info');
    });
  };

  const changeDraft = (taskId: string, patch: Partial<TaskDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [taskId]: { ...(prev[taskId] ?? FALLBACK_DRAFT), ...patch },
    }));
  };

  const handleSaveTask = async (task: ChecklistTask) => {
    const draft = drafts[task.id] ?? toDraft(task);
    if (
      (draft.status === '완료' || draft.status === '예외승인') &&
      !draft.evidenceNote.trim()
    ) {
      onToast('완료·예외승인 상태에는 증적 메모를 입력해야 합니다.', 'error');
      return;
    }
    setSavingTaskId(task.id);
    try {
      const res = await updateChecklistTask(task.id, {
        status: draft.status,
        ...(draft.assigneeId ? { assigneeId: draft.assigneeId } : {}),
        ...(draft.dueDate ? { dueDate: draft.dueDate } : {}),
        evidenceNote: draft.evidenceNote.trim(),
      });
      setRemoteInstances((prev) => {
        const base = prev ?? {
          instances: workspace.checklistInstances,
          tasks: workspace.checklistTasks,
        };
        const nextTasks = base.tasks.map((t) => (t.id === res.task.id ? res.task : t));
        const target = base.instances.find((i) => i.id === task.instanceId);
        const instanceTasks = nextTasks.filter((t) => t.instanceId === task.instanceId);
        const allCompleted =
          target?.status === '진행중' && instanceTasks.length > 0 &&
          instanceTasks.every((t) => t.status === '완료');
        return {
          instances: allCompleted
            ? base.instances.map((i) =>
                i.id === task.instanceId ? { ...i, status: '완료' as const } : i
              )
            : base.instances,
          tasks: nextTasks,
        };
      });
      setDrafts((prev) => ({ ...prev, [res.task.id]: toDraft(res.task) }));
      onToast(`'${task.title}' 항목이 저장되었습니다.`, 'success');
      await onRefresh();
    } catch (err) {
      onToast(errorMessage(err), 'error');
    } finally {
      setSavingTaskId(null);
    }
  };

  const handleCancelInstance = async (instance: ChecklistInstance) => {
    setCancellingId(instance.id);
    try {
      const res = await cancelChecklistInstance(instance.id);
      setRemoteInstances((prev) => {
        const base = prev ?? {
          instances: workspace.checklistInstances,
          tasks: workspace.checklistTasks,
        };
        return {
          instances: base.instances.map((i) => (i.id === res.instance.id ? res.instance : i)),
          tasks: base.tasks,
        };
      });
      setConfirmCancelId(null);
      onToast(`실행건 ${instance.id}이(가) 취소되었습니다.`, 'info');
      await onRefresh();
    } catch (err) {
      onToast(errorMessage(err), 'error');
    } finally {
      setCancellingId(null);
    }
  };

  const activeCount = instances.filter((i) => i.status === '진행중').length;
  const completedCount = instances.filter((i) => i.status === '완료').length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink tracking-tight flex items-center gap-2">
            <ClipboardList className="w-6 h-6 text-brand" />
            보안 체크리스트 실행
          </h1>
          <p className="text-xs text-body mt-1">
            입사·이동·정기점검 템플릿을 임직원별 실행건으로 생성하고, 담당자·기한·증적을 추적합니다.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-body tabular-nums shrink-0">
          <StatusBadge label={`진행중 ${activeCount}`} tone="info" />
          <StatusBadge label={`완료 ${completedCount}`} tone="success" showIcon={false} />
          <span>
            전체 <strong className="text-ink">{instances.length}</strong>건
          </span>
        </div>
      </div>

      {/* 실행건 생성 폼 */}
      <form
        onSubmit={(e) => void handleCreate(e)}
        className="bg-surface rounded-xl border border-line p-4 space-y-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-ink">
            <Plus className="w-4 h-4 text-brand" />
            실행건 생성
          </div>
          {!canManage && (
            <div className="flex items-center gap-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              실행건 생성·취소는 관리자(OWNER/SECURITY_ADMIN)만 가능합니다.
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[1fr_1fr_auto] gap-3 items-end">
          <div>
            <label className="block text-xs font-semibold text-body-strong mb-1">
              체크리스트 템플릿 *
            </label>
            <select
              value={selectedTemplate?.id ?? ''}
              onChange={(e) => setSelectedTemplateId(e.target.value)}
              disabled={!canManage || enabledTemplates.length === 0}
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface text-xs text-body-strong disabled:bg-canvas disabled:text-muted focus:outline-none focus:border-brand"
            >
              {enabledTemplates.length === 0 && <option value="">활성 템플릿 없음</option>}
              {groupedTemplates.map((group) => (
                <optgroup
                  key={group.category}
                  label={`${CATEGORY_LABELS[group.category]} (${group.category})`}
                >
                  {group.list.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                    </option>
                  ))}
                </optgroup>
              ))}
              {otherTemplates.length > 0 && (
                <optgroup label="기타">
                  {otherTemplates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-body-strong mb-1">대상 임직원 *</label>
            <select
              value={selectedMember?.id ?? ''}
              onChange={(e) => setSelectedMemberId(e.target.value)}
              disabled={!canManage || workspace.members.length === 0}
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface text-xs text-body-strong disabled:bg-canvas disabled:text-muted focus:outline-none focus:border-brand"
            >
              {workspace.members.length === 0 && <option value="">임직원 없음</option>}
              {workspace.members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name} · {member.dept} ({member.roleTitle})
                </option>
              ))}
            </select>
          </div>
          {canManage && (
            <button
              type="submit"
              disabled={creating || !selectedTemplate || !selectedMember}
              className="px-4 py-2 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              {creating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              {creating ? '생성 중...' : '실행건 생성'}
            </button>
          )}
        </div>
        <p className="text-[11px] text-body">
          선택한 템플릿의 항목이 실행건으로 복사되며, 담당자·기한은 템플릿 기준으로 자동 배정됩니다.
        </p>
      </form>

      {/* 템플릿 관리: 관리자 또는 위임받은 보안관리자(SECURITY_ADMIN)만 */}
      {canManage && (
        <section className="bg-surface rounded-xl border border-line overflow-hidden">
          <button
            type="button"
            onClick={() => setManageOpen((open) => !open)}
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left hover:bg-canvas"
          >
            <span className="flex items-center gap-2 text-sm font-bold text-ink">
              <ClipboardList className="w-4 h-4 text-brand" />
              체크리스트 템플릿 관리
              <span className="text-[11px] font-medium text-body">
                {templates.length}개 템플릿 · {templateItems.length}개 항목
              </span>
            </span>
            {manageOpen ? (
              <ChevronUp className="w-4 h-4 text-muted" />
            ) : (
              <ChevronDown className="w-4 h-4 text-muted" />
            )}
          </button>

          {manageOpen && (
            <div className="space-y-4 border-t border-line-soft p-4">
              {/* 새 템플릿 추가 */}
              <div className="flex flex-wrap items-end gap-2">
                <label className="block text-[11px] font-semibold text-body-strong">
                  새 템플릿명
                  <input
                    type="text"
                    value={newTemplateName}
                    onChange={(e) => setNewTemplateName(e.target.value)}
                    placeholder="예: 반기 정기 보안점검"
                    className="mt-1 w-56 px-3 py-2 rounded-lg border border-line text-xs focus:outline-none focus:border-brand"
                  />
                </label>
                <label className="block text-[11px] font-semibold text-body-strong">
                  분류
                  <select
                    value={newTemplateCategory}
                    onChange={(e) => setNewTemplateCategory(e.target.value as ChecklistCategory)}
                    className="mt-1 px-3 py-2 rounded-lg border border-line bg-surface text-xs focus:outline-none focus:border-brand"
                  >
                    {CATEGORY_ORDER.map((category) => (
                      <option key={category} value={category}>
                        {CATEGORY_LABELS[category]}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={managing}
                  onClick={handleCreateTemplate}
                  className="px-3 py-2 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  템플릿 추가
                </button>
              </div>

              {/* 템플릿별 항목 관리 */}
              {templates.map((template) => {
                const items = templateItems.filter((it) => it.templateId === template.id);
                return (
                  <div key={template.id} className="rounded-lg border border-line p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-ink">{template.name}</span>
                      <StatusBadge
                        label={CATEGORY_LABELS[template.category] ?? template.category}
                        tone="info"
                        showIcon={false}
                      />
                      <StatusBadge
                        label={template.enabled ? '활성' : '비활성'}
                        tone={template.enabled ? 'success' : 'neutral'}
                        showIcon={false}
                      />
                      <span className="text-[11px] text-body">항목 {items.length}개</span>
                      <div className="ml-auto flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={managing}
                          onClick={() => handleToggleTemplate(template)}
                          className="px-2.5 py-1.5 rounded-md border border-line text-[11px] font-semibold text-body hover:bg-canvas disabled:opacity-50"
                        >
                          {template.enabled ? '비활성화' : '활성화'}
                        </button>
                        <button
                          type="button"
                          disabled={managing}
                          onClick={() => handleDeleteTemplate(template)}
                          className="px-2 py-1.5 rounded-md border border-rose-200 text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                          aria-label={`${template.name} 템플릿 삭제`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <ul className="divide-y divide-line-soft rounded-md border border-line-soft">
                      {items.map((item) => (
                        <li key={item.id} className="px-3 py-2">
                          {editingItem?.id === item.id ? (
                            <div className="space-y-2">
                              <input
                                type="text"
                                value={editingItem.title}
                                onChange={(e) =>
                                  setEditingItem({ ...editingItem, title: e.target.value })
                                }
                                className="w-full px-2.5 py-1.5 rounded-md border border-line text-xs focus:outline-none focus:border-brand"
                              />
                              <input
                                type="text"
                                value={editingItem.description}
                                onChange={(e) =>
                                  setEditingItem({ ...editingItem, description: e.target.value })
                                }
                                placeholder="설명"
                                className="w-full px-2.5 py-1.5 rounded-md border border-line text-xs focus:outline-none focus:border-brand"
                              />
                              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                <label className="flex items-center gap-1 text-body">
                                  기한(일)
                                  <input
                                    type="number"
                                    min={0}
                                    max={365}
                                    value={editingItem.dueDays}
                                    onChange={(e) =>
                                      setEditingItem({
                                        ...editingItem,
                                        dueDays: Number(e.target.value),
                                      })
                                    }
                                    className="w-16 px-2 py-1 rounded-md border border-line text-xs"
                                  />
                                </label>
                                <label className="flex items-center gap-1 text-body">
                                  담당 역할
                                  <select
                                    value={editingItem.role}
                                    onChange={(e) =>
                                      setEditingItem({
                                        ...editingItem,
                                        role: e.target.value as RbacRole,
                                      })
                                    }
                                    className="px-2 py-1 rounded-md border border-line bg-surface text-xs"
                                  >
                                    {(['OWNER', 'SECURITY_ADMIN', 'ASSET_OWNER', 'VIEWER', 'AUDITOR'] as RbacRole[]).map(
                                      (role) => (
                                        <option key={role} value={role}>
                                          {role}
                                        </option>
                                      )
                                    )}
                                  </select>
                                </label>
                                <button
                                  type="button"
                                  disabled={managing}
                                  onClick={handleSaveItem}
                                  className="px-2.5 py-1 rounded-md bg-brand text-white text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                                >
                                  <Save className="w-3 h-3" />
                                  저장
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingItem(null)}
                                  className="px-2 py-1 rounded-md border border-line text-body flex items-center gap-1"
                                >
                                  <X className="w-3 h-3" />
                                  취소
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs text-body-strong">{item.title}</span>
                              {item.required && (
                                <span className="text-[10px] font-semibold text-brand">필수</span>
                              )}
                              <span className="text-[11px] text-body">
                                {item.defaultAssigneeRole} · {item.dueDays}일
                              </span>
                              <div className="ml-auto flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingItem({
                                      id: item.id,
                                      title: item.title,
                                      description: item.description,
                                      dueDays: item.dueDays,
                                      role: item.defaultAssigneeRole,
                                    })
                                  }
                                  className="p-1.5 rounded-md text-body hover:bg-canvas"
                                  aria-label={`${item.title} 수정`}
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={managing}
                                  onClick={() => handleDeleteItem(item)}
                                  className="p-1.5 rounded-md text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                                  aria-label={`${item.title} 삭제`}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          )}
                        </li>
                      ))}
                      {items.length === 0 && (
                        <li className="px-3 py-2 text-[11px] text-muted">등록된 항목이 없습니다.</li>
                      )}
                    </ul>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={newItemTitles[template.id] ?? ''}
                        onChange={(e) =>
                          setNewItemTitles((prev) => ({ ...prev, [template.id]: e.target.value }))
                        }
                        placeholder="새 점검 항목 제목"
                        className="flex-1 px-3 py-2 rounded-lg border border-line text-xs focus:outline-none focus:border-brand"
                      />
                      <button
                        type="button"
                        disabled={managing}
                        onClick={() => handleAddItem(template.id)}
                        className="px-3 py-2 rounded-lg border border-brand text-brand text-xs font-semibold flex items-center gap-1 hover:bg-brand-soft disabled:opacity-50"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        항목 추가
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {loading && (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-body">
          <Loader2 className="w-4 h-4 animate-spin text-brand" />
          체크리스트를 불러오는 중입니다...
        </div>
      )}

      {/* 실행건 카드 목록 */}
      <div className="space-y-3">
        {!loading && instances.length === 0 && (
          <div className="bg-surface rounded-xl border border-dashed border-line-strong p-10 text-center text-xs text-body">
            아직 생성된 실행건이 없습니다. 상단에서 템플릿과 대상 임직원을 선택해 실행건을 생성하세요.
          </div>
        )}

        {instances.map((instance) => {
          const instanceTasks = tasks.filter((t) => t.instanceId === instance.id);
          const doneCount = instanceTasks.filter((t) => t.status === '완료').length;
          const progress = instanceTasks.length
            ? Math.round((doneCount / instanceTasks.length) * 100)
            : 0;
          const template = templates.find((t) => t.id === instance.templateId);
          const member = workspace.members.find((m) => m.id === instance.memberId);
          const expanded = Boolean(expandedIds[instance.id]);
          const closed = instance.status !== '진행중';

          return (
            <div
              key={instance.id}
              className={`bg-surface rounded-xl border ${
                closed ? 'border-line bg-canvas/60' : 'border-line'
              }`}
            >
              <div className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-body tabular-nums">
                    <span className="font-mono font-bold text-brand-strong">{instance.id}</span>
                    <span aria-hidden="true">·</span>
                    <StatusBadge label={instance.status} tone={INSTANCE_TONE[instance.status]} />
                    {template && (
                      <StatusBadge
                        label={`${CATEGORY_LABELS[template.category] ?? template.category} · ${template.name}`}
                        tone="info"
                        showIcon={false}
                      />
                    )}
                  </div>
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-sm font-bold text-ink">
                      {member?.name ?? instance.memberId}
                    </span>
                    <span className="text-[11px] text-body">
                      {member ? `${member.dept} · ${member.roleTitle}` : '임직원 정보 없음'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-body tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <CalendarDays className="w-3.5 h-3.5" />
                      생성일 {instance.createdAt.slice(0, 10)}
                    </span>
                    <span>태스크 {instanceTasks.length}개</span>
                    <span>생성자 {memberLabel(instance.createdBy)}</span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row lg:items-center gap-3 shrink-0">
                  <div className="w-full sm:w-44">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-body tabular-nums">
                      <span>진행률</span>
                      <span>
                        {doneCount}/{instanceTasks.length} · {progress}%
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-line-soft overflow-hidden mt-1">
                      <div
                        className={`h-full rounded-full ${
                          progress === 100 ? 'bg-emerald-500' : 'bg-brand'
                        }`}
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedIds((prev) => ({ ...prev, [instance.id]: !prev[instance.id] }))
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-line bg-surface hover:bg-canvas text-xs font-semibold text-body-strong flex items-center gap-1 whitespace-nowrap"
                    >
                      <CheckSquare className="w-3.5 h-3.5 text-brand" />
                      {expanded ? '접기' : '태스크 보기'}
                      {expanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                    {canManage && instance.status === '진행중' && (
                      <>
                        {confirmCancelId === instance.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={cancellingId === instance.id}
                              onClick={() => void handleCancelInstance(instance)}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap flex items-center gap-1"
                            >
                              {cancellingId === instance.id && (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              )}
                              취소 확인
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmCancelId(null)}
                              className="px-2 py-1.5 rounded-lg border border-line text-xs text-body"
                            >
                              돌아가기
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmCancelId(instance.id)}
                            className="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            취소
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>

              {expanded && (
                <div className="border-t border-line overflow-x-auto">
                  <table className="w-full min-w-[900px] text-left text-xs">
                    <thead className="bg-canvas text-[11px] font-semibold text-body">
                      <tr>
                        <th className="px-4 py-2.5 w-[28%]">항목명</th>
                        <th className="px-3 py-2.5 w-[12%]">상태</th>
                        <th className="px-3 py-2.5 w-[15%]">담당자</th>
                        <th className="px-3 py-2.5 w-[14%]">기한</th>
                        <th className="px-3 py-2.5">증적</th>
                        <th className="px-3 py-2.5 w-[9%] text-right">저장</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line-soft">
                      {instanceTasks.map((task) => {
                        const draft = drafts[task.id] ?? toDraft(task);
                        const item = templateItems.find((i) => i.id === task.templateItemId);
                        const overdue = isOverdue(draft, today);
                        const editable =
                          instance.status === '진행중' &&
                          (canManage || task.assigneeId === currentMemberId);
                        const dirty = isDirty(task, draft);
                        return (
                          <tr key={task.id} className={overdue ? 'bg-rose-50/60' : undefined}>
                            <td className="px-4 py-2.5 align-top">
                              <div className="font-semibold text-ink flex flex-wrap items-center gap-1.5">
                                {task.title}
                                {item?.required && (
                                  <span className="px-1.5 py-0.5 rounded bg-brand-soft text-brand-strong border border-brand-ring text-[10px] font-semibold">
                                    필수
                                  </span>
                                )}
                              </div>
                              {item?.description && (
                                <p className="text-[11px] text-body mt-0.5 leading-snug">
                                  {item.description}
                                </p>
                              )}
                              <p className="font-mono text-[10px] text-muted mt-1">{task.id}</p>
                              {task.completedAt && (
                                <p className="text-[10px] text-emerald-700 tabular-nums mt-0.5">
                                  완료 {task.completedAt.slice(0, 10)} · {memberLabel(task.completedBy)}
                                </p>
                              )}
                            </td>
                            <td className="px-3 py-2.5 align-top">
                              <select
                                value={draft.status}
                                disabled={!editable}
                                onChange={(e) =>
                                  changeDraft(task.id, { status: e.target.value as ChecklistTaskStatus })
                                }
                                className="w-full px-2 py-1.5 rounded-lg border border-line bg-surface text-xs text-body-strong disabled:bg-canvas disabled:text-muted focus:outline-none focus:border-brand"
                              >
                                {TASK_STATUSES.map((status) => (
                                  <option key={status} value={status}>
                                    {status}
                                  </option>
                                ))}
                              </select>
                              <div className="mt-1">
                                <StatusBadge
                                  label={draft.status}
                                  tone={TASK_STATUS_TONE[draft.status]}
                                  showIcon={false}
                                />
                              </div>
                            </td>
                            <td className="px-3 py-2.5 align-top">
                              <select
                                value={draft.assigneeId}
                                disabled={!editable}
                                onChange={(e) => changeDraft(task.id, { assigneeId: e.target.value })}
                                className="w-full px-2 py-1.5 rounded-lg border border-line bg-surface text-xs text-body-strong disabled:bg-canvas disabled:text-muted focus:outline-none focus:border-brand"
                              >
                                <option value="">미지정</option>
                                {workspace.members.map((member) => (
                                  <option key={member.id} value={member.id}>
                                    {member.name} · {member.dept}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-3 py-2.5 align-top">
                              <input
                                type="date"
                                value={draft.dueDate}
                                disabled={!editable}
                                onChange={(e) => changeDraft(task.id, { dueDate: e.target.value })}
                                className={`w-full px-2 py-1.5 rounded-lg border text-xs tabular-nums bg-surface disabled:bg-canvas focus:outline-none focus:border-brand ${
                                  overdue
                                    ? 'border-rose-300 text-rose-700 font-semibold'
                                    : 'border-line text-body-strong'
                                }`}
                              />
                              {overdue && (
                                <div className="mt-1 flex items-center gap-1 text-[10px] font-semibold text-rose-600">
                                  <AlertTriangle className="w-3 h-3 shrink-0" />
                                  기한 초과
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 align-top">
                              <textarea
                                rows={2}
                                value={draft.evidenceNote}
                                disabled={!editable}
                                onChange={(e) => changeDraft(task.id, { evidenceNote: e.target.value })}
                                placeholder="완료·예외승인 시 증적 메모 필수"
                                className="w-full px-2 py-1.5 rounded-lg border border-line bg-surface text-xs text-body-strong placeholder:text-muted disabled:bg-canvas resize-y focus:outline-none focus:border-brand"
                              />
                            </td>
                            <td className="px-3 py-2.5 align-top text-right">
                              <button
                                type="button"
                                disabled={!editable || !dirty || savingTaskId === task.id}
                                onClick={() => void handleSaveTask(task)}
                                className="px-2.5 py-1.5 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-40 disabled:hover:bg-brand text-white text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap ml-auto"
                              >
                                {savingTaskId === task.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Save className="w-3 h-3" />
                                )}
                                저장
                              </button>
                              {!editable && (
                                <p className="text-[10px] text-muted mt-1 leading-tight">
                                  담당자 본인 또는 관리자만 수정
                                </p>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {instanceTasks.length === 0 && (
                        <tr>
                          <td colSpan={6} className="px-4 py-6 text-center text-xs text-body">
                            등록된 태스크가 없습니다.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const FALLBACK_DRAFT: TaskDraft = {
  status: '미착수',
  assigneeId: '',
  dueDate: '',
  evidenceNote: '',
};
