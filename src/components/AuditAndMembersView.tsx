import { useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import { formatKoreaTime } from '../shared/risk';
import type { RbacRole, WorkspaceSnapshot } from '../shared/types';
import { StatusBadge } from './StatusBadge';

interface AuditLogViewProps {
  workspace: WorkspaceSnapshot;
  onVerifyChain: () => Promise<void>;
  onCopyHash: (hash: string) => void;
  onExportAuditJson: () => void;
}

export function AuditLogView({
  workspace,
  onVerifyChain,
  onCopyHash,
  onExportAuditJson,
}: AuditLogViewProps) {
  const [verifying, setVerifying] = useState(false);
  const v = workspace.auditVerification;

  const handleVerify = async () => {
    setVerifying(true);
    try {
      await onVerifyChain();
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            감사 로그 (SHA-256 무결성 체인)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            모든 정보자산 변경, 퇴직 등록, 권한 회수, 승인 및 문서 발행 이력이 직전 해시와 연결되어 위변조 여부를 검증합니다.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold tabular-nums ${
              v.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {v.ok ? (
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-rose-600" />
            )}
            <span>
              {v.ok
                ? `체인 검증 정상 · ${v.totalRows}건 무결`
                : `불일치 감지 (seq ${v.brokenAt})`}
            </span>
          </div>

          <button
            type="button"
            disabled={verifying}
            onClick={() => void handleVerify()}
            className="px-3.5 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${verifying ? 'animate-spin' : ''}`} />
            실시간 체인 검증
          </button>

          <button
            type="button"
            onClick={onExportAuditJson}
            className="px-3.5 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            감사 증적 JSON
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                <th className="py-3 px-4">순번</th>
                <th className="py-3 px-4">발생 일시 (KST)</th>
                <th className="py-3 px-4">수행자</th>
                <th className="py-3 px-4">이벤트 유형</th>
                <th className="py-3 px-4">상세 내역</th>
                <th className="py-3 px-4">SHA-256 해시 (복사)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {workspace.auditLogs.map((log) => (
                <tr key={log.seq} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-mono text-slate-500 tabular-nums">
                    #{log.seq}
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                    {formatKoreaTime(log.ts)}
                  </td>
                  <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                    {log.actorName}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <StatusBadge label={log.type} tone="info" showIcon={false} />
                  </td>
                  <td className="py-3 px-4 text-slate-700">{log.detail}</td>
                  <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onCopyHash(log.hash)}
                      title={`전체 해시 복사: ${log.hash}`}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 tabular-nums"
                    >
                      <Lock className="w-3 h-3" />
                      <span>
                        {log.hash.slice(0, 8)}…{log.hash.slice(-8)}
                      </span>
                      <Copy className="w-3 h-3 opacity-70" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

interface MembersViewProps {
  workspace: WorkspaceSnapshot;
  currentMemberId: string;
  onAddMember: (payload: {
    name: string;
    email: string;
    dept: string;
    roleTitle: string;
    rbacRole: RbacRole;
  }) => Promise<void>;
  onUpdateMember: (
    memberId: string,
    payload: {
      name: string;
      email: string;
      dept: string;
      roleTitle: string;
      rbacRole: RbacRole;
      status?: string;
      password?: string;
    }
  ) => Promise<void>;
  onDeleteMember: (memberId: string) => Promise<void>;
  onSwitchOperator: (memberId: string) => Promise<void>;
  onStartOffboarding?: (memberId: string) => void;
}

const ROLE_LABEL: Record<RbacRole, string> = {
  OWNER: 'Owner (전체 권한)',
  SECURITY_ADMIN: '보안관리자',
  ASSET_OWNER: '자산책임자',
  VIEWER: '열람자',
  AUDITOR: '감사자 (읽기 전용)',
};

export function MembersView({
  workspace,
  currentMemberId,
  onAddMember,
  onUpdateMember,
  onDeleteMember,
  onSwitchOperator,
  onStartOffboarding,
}: MembersViewProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editDept, setEditDept] = useState('');
  const [editRoleTitle, setEditRoleTitle] = useState('');
  const [editRbac, setEditRbac] = useState<RbacRole>('ASSET_OWNER');
  const [editStatus, setEditStatus] = useState('재직중');
  const [editPassword, setEditPassword] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [dept, setDept] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [rbacRole, setRbacRole] = useState<RbacRole>('ASSET_OWNER');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onAddMember({ name, email, dept, roleTitle, rbacRole });
    setName('');
    setEmail('');
    setDept('');
    setRoleTitle('');
    setShowAdd(false);
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMemberId) return;
    await onUpdateMember(editingMemberId, {
      name: editName,
      email: editEmail,
      dept: editDept,
      roleTitle: editRoleTitle,
      rbacRole: editRbac,
      status: editStatus,
      password: editPassword || undefined,
    });
    setEditingMemberId(null);
    setEditName('');
    setEditEmail('');
    setEditDept('');
    setEditRoleTitle('');
    setEditRbac('ASSET_OWNER');
    setEditStatus('재직중');
    setEditPassword('');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            조직 · 멤버 허브 (Single Source of Truth)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            임직원 마스터 데이터를 기준으로 정보자산 책임자 지정 및 퇴직 프로세스가 연결되며, 역할 등급(RBAC)에 따라 서버 API 권한이 통제됩니다.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((prev) => !prev)}
          className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <UserPlus className="w-4 h-4" />
          임직원 등록
        </button>
      </div>

      {showAdd && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="bg-white rounded-xl p-5 border border-indigo-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
        >
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              이름 *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="홍길동"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              이메일 *
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="gildong@secuflow.io"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              부서 *
            </label>
            <input
              type="text"
              required
              value={dept}
              onChange={(e) => setDept(e.target.value)}
              placeholder="플랫폼팀"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              직무 *
            </label>
            <input
              type="text"
              required
              value={roleTitle}
              onChange={(e) => setRoleTitle(e.target.value)}
              placeholder="클라우드 엔지니어"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              권한 등급 *
            </label>
            <select
              value={rbacRole}
              onChange={(e) => setRbacRole(e.target.value as RbacRole)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
            >
              <option value="ASSET_OWNER">자산책임자</option>
              <option value="SECURITY_ADMIN">보안관리자</option>
              <option value="AUDITOR">감사자 (읽기 전용)</option>
              <option value="VIEWER">열람자</option>
              <option value="OWNER">Owner</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="flex-1 py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
            >
              등록
            </button>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="py-2 px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
            >
              취소
            </button>
          </div>
        </form>
      )}

      {editingMemberId && (
        <form
          onSubmit={(e) => void handleEditSubmit(e)}
          className="bg-white rounded-xl p-5 border border-indigo-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
        >
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">이름 *</label>
            <input
              type="text"
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="홍길동"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">이메일 *</label>
            <input
              type="email"
              required
              value={editEmail}
              onChange={(e) => setEditEmail(e.target.value)}
              placeholder="gildong@secuflow.io"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">부서 *</label>
            <input
              type="text"
              required
              value={editDept}
              onChange={(e) => setEditDept(e.target.value)}
              placeholder="보안팀"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">직무 *</label>
            <input
              type="text"
              required
              value={editRoleTitle}
              onChange={(e) => setEditRoleTitle(e.target.value)}
              placeholder="클라우드 엔지니어"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">권한 등급 *</label>
            <select
              value={editRbac}
              onChange={(e) => setEditRbac(e.target.value as RbacRole)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
            >
              <option value="ASSET_OWNER">자산책임자</option>
              <option value="SECURITY_ADMIN">보안관리자</option>
              <option value="AUDITOR">감사자 (읽기 전용)</option>
              <option value="VIEWER">열람자</option>
              <option value="OWNER">Owner</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">재직 상태</label>
            <select
              value={editStatus}
              onChange={(e) => setEditStatus(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
            >
              <option value="재직중">재직중</option>
              <option value="퇴직진행">퇴직진행</option>
              <option value="퇴직완료">퇴직완료</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              초기 비밀번호 (변경 시, 12자 이상)
            </label>
            <input
              type="password"
              minLength={12}
              value={editPassword}
              onChange={(e) => setEditPassword(e.target.value)}
              placeholder="비밀번호 입력"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="flex-1 py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
            >
              저장
            </button>
            <button
              type="button"
              onClick={() => setEditingMemberId(null)}
              className="py-2 px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
            >
              취소
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                <th className="py-3 px-4">이름</th>
                <th className="py-3 px-4">이메일</th>
                <th className="py-3 px-4">소속 부서 · 직무</th>
                <th className="py-3 px-4">RBAC 권한 등급</th>
                <th className="py-3 px-4">할당된 정보자산</th>
                <th className="py-3 px-4">재직 상태</th>
                <th className="py-3 px-4 text-right">세션 · 퇴직 연동</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {workspace.members.map((m) => {
                const assigned = workspace.assets.filter((a) => a.ownerId === m.id);
                const statusTone =
                  m.status === '재직중'
                    ? 'success'
                    : m.status === '퇴직진행'
                      ? 'warning'
                      : 'neutral';
                const isCurrent = m.id === currentMemberId;
                const canOffboard =
                  Boolean(onStartOffboarding) &&
                  m.status === '재직중' &&
                  m.rbacRole !== 'OWNER' &&
                  m.rbacRole !== 'AUDITOR';

                return (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-bold text-slate-900 whitespace-nowrap">
                      {m.name}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                      {m.email}
                    </td>
                    <td className="py-3 px-4 text-slate-700">
                      <span className="font-semibold">{m.dept}</span> · {m.roleTitle}
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                      {ROLE_LABEL[m.rbacRole]}
                    </td>
                    <td className="py-3 px-4 tabular-nums">
                      {assigned.length > 0 ? (
                        <span className="font-mono text-slate-700">
                          {assigned.map((a) => a.id).join(' · ')}
                        </span>
                      ) : (
                        <span className="text-slate-400">없음</span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge label={m.status} tone={statusTone} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {isCurrent ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            현재 활성 세션
                          </span>
                        ) : m.status === '재직중' ? (
                          <button
                            type="button"
                            onClick={() => void onSwitchOperator(m.id)}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 hover:border-indigo-400 text-indigo-600 text-[11px] font-semibold"
                          >
                            이 계정으로 전환
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">세션 불가</span>
                        )}
                        {canOffboard && (
                          <button
                            type="button"
                            onClick={() => onStartOffboarding?.(m.id)}
                            className="px-2.5 py-1 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700 text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <UserMinus className="w-3 h-3" />
                            퇴직 처리
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMemberId(m.id);
                            setEditName(m.name);
                            setEditEmail(m.email);
                            setEditDept(m.dept);
                            setEditRoleTitle(m.roleTitle);
                            setEditRbac(m.rbacRole);
                            setEditStatus(m.status);
                            setEditPassword('');
                          }}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 hover:border-indigo-400 text-indigo-600 text-[11px] font-semibold"
                        >
                          수정
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`임직원 ${m.name}(${m.dept})을(를) 삭제하시겠습니까?`)) {
                              void onDeleteMember(m.id);
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700 text-[11px] font-semibold"
                        >
                          삭제
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
