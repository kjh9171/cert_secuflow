import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Layers,
  Pencil,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { WorkspaceSnapshot } from '../shared/types';
import { createDepartment, deleteDepartment, updateDepartment } from '../lib/api';
import { StatusBadge } from './StatusBadge';

export interface OrganizationViewProps {
  workspace: WorkspaceSnapshot;
  canManage: boolean;
  onToast: (msg: string, tone?: 'success' | 'error' | 'warning') => void;
  onRefresh: () => Promise<void>;
}

type Dept = WorkspaceSnapshot['departments'][number];
type Member = WorkspaceSnapshot['members'][number];
type EmployeeEvent = NonNullable<Member['history']>[number];

const ROLE_LABEL: Record<string, string> = {
  OWNER: 'Owner',
  SECURITY_ADMIN: '보안관리자',
  ASSET_OWNER: '자산책임자',
  VIEWER: '열람자',
  AUDITOR: '감사자',
};

const EVENT_LABEL: Record<EmployeeEvent['kind'], string> = {
  onboard: '입사',
  transfer: '부서이동',
  role_change: '권한변경',
  status_change: '재직상태 변경',
};

const EVENT_TONE: Record<EmployeeEvent['kind'], 'success' | 'info' | 'warning' | 'neutral'> = {
  onboard: 'success',
  transfer: 'info',
  role_change: 'warning',
  status_change: 'neutral',
};

function errMessage(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

export function OrganizationView({ workspace, canManage, onToast, onRefresh }: OrganizationViewProps) {
  const [deptQuery, setDeptQuery] = useState('');
  const [memberQuery, setMemberQuery] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [newDeptName, setNewDeptName] = useState('');
  const [newParentId, setNewParentId] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [expandedMemberId, setExpandedMemberId] = useState<string | null>(null);

  const deptById = useMemo(
    () => new Map(workspace.departments.map((d) => [d.id, d])),
    [workspace.departments],
  );

  // 부서별 임직원 수 / 자산 수 (자산은 해당 부서 임직원의 소유 자산 기준)
  const deptStats = useMemo(() => {
    const stats = new Map<string, { members: number; assets: number }>();
    for (const d of workspace.departments) stats.set(d.id, { members: 0, assets: 0 });
    const ownerToDept = new Map<string, string>();
    for (const m of workspace.members) {
      const deptId = m.departmentId && deptById.has(m.departmentId)
        ? m.departmentId
        : workspace.departments.find((d) => d.name === m.dept)?.id;
      if (!deptId) continue;
      const stat = stats.get(deptId);
      if (stat) stat.members += 1;
      ownerToDept.set(m.id, deptId);
    }
    for (const a of workspace.assets) {
      if (!a.ownerId) continue;
      const deptId = ownerToDept.get(a.ownerId);
      if (!deptId) continue;
      const stat = stats.get(deptId);
      if (stat) stat.assets += 1;
    }
    return stats;
  }, [workspace.departments, workspace.members, workspace.assets, deptById]);

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, Dept[]>();
    for (const d of workspace.departments) {
      const key = d.parentId && deptById.has(d.parentId) ? d.parentId : null;
      const list = map.get(key) ?? [];
      list.push(d);
      map.set(key, list);
    }
    return map;
  }, [workspace.departments, deptById]);

  // 검색어에 맞는 부서와 그 조상 부서만 표시(트리 맥락 유지)
  const visibleDeptIds = useMemo(() => {
    const q = deptQuery.trim().toLowerCase();
    if (!q) return null;
    const ids = new Set<string>();
    for (const d of workspace.departments) {
      if (!d.name.toLowerCase().includes(q)) continue;
      let current: Dept | undefined = d;
      const seen = new Set<string>();
      while (current && !seen.has(current.id)) {
        ids.add(current.id);
        seen.add(current.id);
        current = current.parentId ? deptById.get(current.parentId) : undefined;
      }
    }
    return ids;
  }, [workspace.departments, deptQuery, deptById]);

  const filteredMembers = useMemo(() => {
    const q = memberQuery.trim().toLowerCase();
    if (!q) return workspace.members;
    return workspace.members.filter((m) => {
      const deptName = m.departmentId ? deptById.get(m.departmentId)?.name ?? m.dept : m.dept;
      return [m.name, m.email, deptName, m.roleTitle, ROLE_LABEL[m.rbacRole] ?? m.rbacRole, m.status]
        .some((v) => v.toLowerCase().includes(q));
    });
  }, [workspace.members, memberQuery, deptById]);

  const handleCreate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = newDeptName.trim();
    if (!name) {
      onToast('부서명을 입력해 주세요.', 'warning');
      return;
    }
    try {
      await createDepartment({ name, parentId: newParentId || null });
      onToast('부서가 등록되었습니다.', 'success');
      setNewDeptName('');
      setNewParentId('');
      setShowCreate(false);
      await onRefresh();
    } catch (err) {
      onToast(errMessage(err), 'error');
    }
  };

  const handleUpdate = async (dept: Dept) => {
    const name = editName.trim();
    if (!name) {
      onToast('부서명을 입력해 주세요.', 'warning');
      return;
    }
    try {
      await updateDepartment(dept.id, { name });
      onToast('부서명이 수정되었습니다.', 'success');
      setEditingId(null);
      await onRefresh();
    } catch (err) {
      onToast(errMessage(err), 'error');
    }
  };

  const handleDelete = async (dept: Dept) => {
    if (!window.confirm(`'${dept.name}' 부서를 삭제하시겠습니까?`)) return;
    try {
      await deleteDepartment(dept.id);
      onToast('부서가 삭제되었습니다.', 'success');
      await onRefresh();
    } catch (err) {
      onToast(errMessage(err), 'error');
    }
  };

  const renderDept = (dept: Dept, depth: number): ReactNode => {
    if (visibleDeptIds && !visibleDeptIds.has(dept.id)) return null;
    const stat = deptStats.get(dept.id) ?? { members: 0, assets: 0 };
    const childCount = workspace.departments.filter(
      (d) => (d.parentId && deptById.has(d.parentId) ? d.parentId : null) === dept.id,
    ).length;
    const isEditing = editingId === dept.id;

    return (
      <div key={dept.id}>
        <div
          className="flex flex-wrap items-center gap-2 py-2.5 border-b border-line-soft hover:bg-canvas/70"
          style={{ paddingLeft: `${depth * 24 + 12}px`, paddingRight: '12px' }}
        >
          <span className="w-5 shrink-0 flex items-center justify-center text-muted">
            {depth > 0 && <ChevronRight className="w-4 h-4" />}
          </span>
          <Layers className="w-4 h-4 shrink-0 text-brand" />
          {isEditing ? (
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
              <input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="px-2 py-1 rounded-md border border-line-strong text-xs w-40 focus:outline-none focus:ring-2 focus:ring-brand-ring"
                autoFocus
              />
              <button
                type="button"
                onClick={() => void handleUpdate(dept)}
                className="px-2.5 py-1 rounded-md bg-brand text-white text-[11px] font-semibold hover:bg-brand-strong"
              >
                저장
              </button>
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="px-2.5 py-1 rounded-md border border-line text-body text-[11px] font-semibold hover:bg-surface"
              >
                취소
              </button>
            </div>
          ) : (
            <span className="text-sm font-semibold text-ink truncate">{dept.name}</span>
          )}
          <span className="text-[11px] text-body tabular-nums whitespace-nowrap">
            임직원 {stat.members}명 · 자산 {stat.assets}대{childCount > 0 ? ` · 하위 ${childCount}개` : ''}
          </span>
          {canManage && !isEditing && (
            <span className="ml-auto inline-flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                title="부서명 수정"
                onClick={() => {
                  setEditingId(dept.id);
                  setEditName(dept.name);
                }}
                className="p-1.5 rounded-md border border-line text-body hover:text-brand hover:border-brand-ring"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="부서 삭제"
                onClick={() => void handleDelete(dept)}
                className="p-1.5 rounded-md border border-line text-body hover:text-rose-600 hover:border-rose-300"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </span>
          )}
        </div>
        {(childrenByParent.get(dept.id) ?? []).map((child) => renderDept(child, depth + 1))}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* 1. 조직도 / 부서 */}
      <section className="bg-surface rounded-xl border border-line overflow-hidden">
        <div className="p-5 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-ink tracking-tight flex items-center gap-2">
              <Layers className="w-5 h-5 text-brand" />
              조직도 및 부서 관리
            </h2>
            <p className="text-xs text-body mt-1">
              상위부서 기준 트리 구조로 부서를 관리하고, 부서별 임직원·자산 현황을 확인합니다.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                value={deptQuery}
                onChange={(e) => setDeptQuery(e.target.value)}
                placeholder="부서명 검색"
                className="pl-9 pr-8 py-2 rounded-lg border border-line text-xs w-44 focus:outline-none focus:ring-2 focus:ring-brand-ring"
              />
              {deptQuery && (
                <button
                  type="button"
                  onClick={() => setDeptQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-body-strong"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {canManage && (
              <button
                type="button"
                onClick={() => setShowCreate((v) => !v)}
                className="px-3.5 py-2 rounded-lg bg-brand hover:bg-brand-strong text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                {showCreate ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                {showCreate ? '폼 닫기' : '부서 등록'}
              </button>
            )}
          </div>
        </div>

        {canManage && showCreate && (
          <form onSubmit={(e) => void handleCreate(e)} className="p-5 bg-canvas border-b border-line">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-semibold text-body">부서명</span>
                <input
                  value={newDeptName}
                  onChange={(e) => setNewDeptName(e.target.value)}
                  placeholder="예: 정보보안팀"
                  className="px-3 py-2 rounded-lg border border-line-strong bg-surface text-sm focus:outline-none focus:ring-2 focus:ring-brand-ring"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-semibold text-body">상위부서</span>
                <select
                  value={newParentId}
                  onChange={(e) => setNewParentId(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-line-strong bg-surface text-sm focus:outline-none focus:ring-2 focus:ring-brand-ring"
                >
                  <option value="">최상위 부서</option>
                  {workspace.departments.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="mt-3 flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-brand hover:bg-brand-strong text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                부서 등록 저장
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-line-soft">
          {(childrenByParent.get(null) ?? []).map((d) => renderDept(d, 0))}
          {workspace.departments.length === 0 && (
            <p className="p-8 text-center text-sm text-body">등록된 부서가 없습니다.</p>
          )}
          {workspace.departments.length > 0 && visibleDeptIds?.size === 0 && (
            <p className="p-8 text-center text-sm text-body">검색 결과가 없습니다.</p>
          )}
        </div>
      </section>

      {/* 2. 임직원 테이블 */}
      <section className="bg-surface rounded-xl border border-line overflow-hidden">
        <div className="p-5 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-ink tracking-tight flex items-center gap-2">
              <Users className="w-5 h-5 text-brand" />
              임직원 현황 및 이력
            </h2>
            <p className="text-xs text-body mt-1">
              행을 펼쳐 입사·부서이동·권한변경·재직상태 변경 이력을 확인할 수 있습니다.
            </p>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={memberQuery}
              onChange={(e) => setMemberQuery(e.target.value)}
              placeholder="이름·이메일·부서·역할 검색"
              className="pl-9 pr-8 py-2 rounded-lg border border-line text-xs w-60 focus:outline-none focus:ring-2 focus:ring-brand-ring"
            />
            {memberQuery && (
              <button
                type="button"
                onClick={() => setMemberQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-body-strong"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[860px]">
            <thead>
              <tr className="border-b border-line bg-canvas text-[12px] font-semibold text-body">
                <th className="py-3 px-4">이름</th>
                <th className="py-3 px-4">이메일</th>
                <th className="py-3 px-4">부서</th>
                <th className="py-3 px-4">직무</th>
                <th className="py-3 px-4">역할</th>
                <th className="py-3 px-4">상태</th>
                <th className="py-3 px-4 text-right">이력</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft text-xs">
              {filteredMembers.map((m) => {
                const deptName = m.departmentId
                  ? deptById.get(m.departmentId)?.name ?? m.dept
                  : m.dept;
                const statusTone =
                  m.status === '재직중' ? 'success' : m.status === '퇴직진행' ? 'warning' : 'neutral';
                const expanded = expandedMemberId === m.id;
                const history = [...(m.history ?? [])].sort((a, b) => b.at - a.at);

                return (
                  <MemberRow
                    key={m.id}
                    name={m.name}
                    email={m.email}
                    deptName={deptName}
                    roleTitle={m.roleTitle}
                    roleLabel={ROLE_LABEL[m.rbacRole] ?? m.rbacRole}
                    status={m.status}
                    statusTone={statusTone}
                    expanded={expanded}
                    history={history}
                    onToggle={() => setExpandedMemberId(expanded ? null : m.id)}
                  />
                );
              })}
              {filteredMembers.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-body">
                    조건에 맞는 임직원이 없습니다.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

interface MemberRowProps {
  name: string;
  email: string;
  deptName: string;
  roleTitle: string;
  roleLabel: string;
  status: Member['status'];
  statusTone: 'success' | 'warning' | 'neutral';
  expanded: boolean;
  history: EmployeeEvent[];
  onToggle: () => void;
}

function MemberRow({
  name,
  email,
  deptName,
  roleTitle,
  roleLabel,
  status,
  statusTone,
  expanded,
  history,
  onToggle,
}: MemberRowProps) {
  return (
    <>
      <tr className="hover:bg-canvas/70">
        <td className="py-3 px-4 font-bold text-ink whitespace-nowrap">{name}</td>
        <td className="py-3 px-4 font-mono text-body whitespace-nowrap">{email}</td>
        <td className="py-3 px-4 text-body-strong whitespace-nowrap">{deptName}</td>
        <td className="py-3 px-4 text-body-strong whitespace-nowrap">{roleTitle}</td>
        <td className="py-3 px-4 text-body-strong whitespace-nowrap">{roleLabel}</td>
        <td className="py-3 px-4"><StatusBadge label={status} tone={statusTone} /></td>
        <td className="py-3 px-4 text-right">
          <button
            type="button"
            onClick={onToggle}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-line text-brand text-[11px] font-semibold hover:border-brand-ring hover:bg-brand-soft whitespace-nowrap"
          >
            {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            이력 {history.length}건
          </button>
        </td>
      </tr>
      {expanded && (
        <tr className="bg-canvas/80">
          <td colSpan={7} className="px-4 py-4">
            <div className="text-[11px] font-semibold text-body-strong mb-2">{name} 님의 인사 이력</div>
            {history.length === 0 ? (
              <p className="text-xs text-body">기록된 이력이 없습니다.</p>
            ) : (
              <ol className="relative border-l border-line-strong ml-2 space-y-3">
                {history.map((ev, idx) => (
                  <li key={`${ev.kind}-${ev.at}-${idx}`} className="pl-5 relative">
                    <span className="absolute -left-[5px] top-1 w-2.5 h-2.5 rounded-full bg-brand border-2 border-white" />
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge label={EVENT_LABEL[ev.kind]} tone={EVENT_TONE[ev.kind]} />
                      <span className="text-[11px] text-body tabular-nums">
                        {new Date(ev.at).toLocaleString('ko-KR', { hour12: false })}
                      </span>
                    </div>
                    <p className="text-xs text-body-strong mt-1">
                      {ev.from ? <span className="text-body">{ev.from} → </span> : null}
                      <span className="font-semibold">{ev.to}</span>
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
