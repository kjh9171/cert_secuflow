// 플랫폼 관리자 콘솔: 이용자 계정과 분리된 관리자 저장소를 관리하는 운영사 전용 화면.
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  LogOut,
  Plus,
  ShieldCheck,
  Trash2,
  UserCog,
  X,
} from 'lucide-react';
import { ApiError } from '../lib/api';
import {
  changePlatformAdminPassword,
  createPlatformAdmin,
  deletePlatformAdmin,
  listPlatformAdmins,
  platformAdminLogin,
  platformAdminLogout,
  updatePlatformAdmin,
} from '../lib/platformAdminApi';
import type {
  PlatformAdmin,
  PlatformAdminRole,
  PlatformAdminStatus,
} from '../lib/platformAdminApi';

interface PlatformAdminConsoleProps {
  onExit: () => void;
}

const ROLE_LABEL: Record<PlatformAdminRole, string> = {
  SUPER_ADMIN: '최고 관리자',
  ADMIN: '관리자',
};

const STATUS_LABEL: Record<PlatformAdminStatus, string> = {
  ACTIVE: '활성',
  DISABLED: '비활성',
};

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return err instanceof Error ? err.message : '요청을 처리하지 못했습니다.';
}

export function PlatformAdminConsole({ onExit }: PlatformAdminConsoleProps) {
  const [admin, setAdmin] = useState<PlatformAdmin | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [admins, setAdmins] = useState<PlatformAdmin[]>([]);
  const [editor, setEditor] = useState<{ mode: 'new' } | { mode: 'edit'; admin: PlatformAdmin } | null>(null);
  const [pwOpen, setPwOpen] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await listPlatformAdmins();
      setAdmins(res.admins);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    if (admin) void refresh();
  }, [admin, refresh]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await platformAdminLogin(email, password);
      setAdmin(res.admin);
      setPassword('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    setBusy(true);
    try {
      await platformAdminLogout();
    } catch {
      // 토큰 제거는 클라이언트에서 보장된다.
    } finally {
      setAdmin(null);
      setAdmins([]);
      setEditor(null);
      setPwOpen(false);
      setBusy(false);
    }
  };

  const handleDelete = async (target: PlatformAdmin) => {
    if (!window.confirm(`${target.name} (${target.email}) 관리자를 삭제할까요?`)) return;
    setBusy(true);
    setError(null);
    try {
      await deletePlatformAdmin(target.id);
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative min-h-screen overflow-hidden bg-navy text-white">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          backgroundImage:
            'linear-gradient(rgba(148,163,184,0.07) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.07) 1px, transparent 1px)',
          backgroundSize: '56px 56px',
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -top-40 left-1/2 h-[26rem] w-[40rem] -translate-x-1/2 rounded-full bg-brand/20 blur-3xl"
      />

      <div className="relative mx-auto flex min-h-screen w-full max-w-5xl flex-col px-5 py-6 sm:px-8">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand text-white shadow-lg shadow-brand/30">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold tracking-tight">SecuFlow Platform</p>
              <p className="text-[10px] font-semibold tracking-[0.2em] text-slate-400">
                ADMIN CONSOLE
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            이용자 화면으로
          </button>
        </header>

        <main className="flex flex-1 items-center justify-center py-8">
          {!admin ? (
            <div className="w-full max-w-md">
              <div className="mb-5 text-center">
                <h1 className="text-xl font-bold tracking-tight text-white">플랫폼 관리자 로그인</h1>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  이용자 계정과 분리된 관리자 저장소의 자격증명으로 인증합니다.
                </p>
              </div>
              <form
                onSubmit={(e) => void handleLogin(e)}
                className="space-y-4 rounded-xl border border-white/10 bg-surface p-6 text-ink shadow-2xl"
              >
                <label className="block text-xs font-semibold text-body-strong">
                  관리자 이메일
                  <input
                    type="email"
                    required
                    autoFocus
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@company.com"
                    className="mt-1.5 w-full rounded-lg border border-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand-ring/60 focus:outline-none"
                  />
                </label>
                <label className="block text-xs font-semibold text-body-strong">
                  비밀번호
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="비밀번호 입력"
                    className="mt-1.5 w-full rounded-lg border border-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand-ring/60 focus:outline-none"
                  />
                </label>
                {error && (
                  <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] leading-relaxed text-rose-700">
                    {error}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-lg bg-brand py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-strong disabled:opacity-60"
                >
                  {busy ? '인증 중...' : '관리자 로그인'}
                </button>
              </form>
            </div>
          ) : (
            <div className="w-full space-y-4">
              <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-surface p-5 text-ink shadow-2xl sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-soft text-brand">
                    <UserCog className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-ink">{admin.name}</p>
                    <p className="text-[11px] text-body">
                      {admin.email} · {ROLE_LABEL[admin.role]}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPwOpen((p) => !p)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-[11px] font-semibold text-body hover:bg-canvas"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    내 비밀번호 변경
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-[11px] font-semibold text-body hover:bg-canvas"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    로그아웃
                  </button>
                </div>
              </div>

              {pwOpen && (
                <PasswordPanel
                  onClose={() => setPwOpen(false)}
                  onChanged={() => {
                    setPwOpen(false);
                    setAdmin(null);
                    setAdmins([]);
                  }}
                />
              )}

              {editor && (
                <AdminEditor
                  key={editor.mode === 'edit' ? editor.admin.id : 'new'}
                  editor={editor}
                  onCancel={() => setEditor(null)}
                  onSaved={async () => {
                    setEditor(null);
                    await refresh();
                  }}
                />
              )}

              <div className="overflow-hidden rounded-xl border border-white/10 bg-surface text-ink shadow-2xl">
                <div className="flex flex-col gap-2 border-b border-line-soft px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-ink">플랫폼 관리자 계정</h2>
                    <p className="mt-0.5 text-[11px] text-body">
                      이용자 계정과 분리된 관리자 전용 저장소입니다.
                    </p>
                  </div>
                  {admin.role === 'SUPER_ADMIN' && (
                    <button
                      type="button"
                      onClick={() => setEditor({ mode: 'new' })}
                      className="inline-flex items-center gap-1.5 self-start rounded-lg bg-brand px-3.5 py-2 text-[11px] font-semibold text-white hover:bg-brand-strong"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      관리자 추가
                    </button>
                  )}
                </div>

                {error && (
                  <p role="alert" className="border-b border-rose-200 bg-rose-50 px-5 py-2.5 text-[11px] text-rose-700">
                    {error}
                  </p>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-xs">
                    <thead className="bg-canvas text-[11px] font-semibold text-body">
                      <tr className="border-b border-line">
                        <th className="px-5 py-2.5">관리자</th>
                        <th className="px-3 py-2.5">역할</th>
                        <th className="px-3 py-2.5">상태</th>
                        <th className="px-3 py-2.5">최근 로그인</th>
                        <th className="px-5 py-2.5 text-right">작업</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line-soft">
                      {admins.map((row) => (
                        <tr key={row.id} className="hover:bg-canvas/70">
                          <td className="px-5 py-3">
                            <p className="font-semibold text-ink">{row.name}</p>
                            <p className="mt-0.5 font-mono text-[11px] text-body">{row.email}</p>
                          </td>
                          <td className="px-3 py-3">
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                row.role === 'SUPER_ADMIN'
                                  ? 'bg-brand-soft text-brand-strong'
                                  : 'bg-canvas text-body'
                              }`}
                            >
                              {ROLE_LABEL[row.role]}
                            </span>
                          </td>
                          <td className="px-3 py-3">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                row.status === 'ACTIVE'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-canvas text-body'
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  row.status === 'ACTIVE' ? 'bg-emerald-500' : 'bg-muted'
                                }`}
                              />
                              {STATUS_LABEL[row.status]}
                            </span>
                          </td>
                          <td className="px-3 py-3 tabular-nums text-body">
                            {row.lastLoginAt
                              ? new Date(row.lastLoginAt).toLocaleString('ko-KR')
                              : '기록 없음'}
                          </td>
                          <td className="px-5 py-3">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditor({ mode: 'edit', admin: row })}
                                disabled={admin.role !== 'SUPER_ADMIN' || row.id === admin.id}
                                className="rounded-md border border-line px-2 py-1 text-[10px] font-semibold text-body hover:bg-canvas disabled:opacity-40"
                              >
                                수정
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDelete(row)}
                                disabled={admin.role !== 'SUPER_ADMIN' || row.id === admin.id}
                                className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-2 py-1 text-[10px] font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                              >
                                <Trash2 className="h-3 w-3" />
                                삭제
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {admins.length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-5 py-10 text-center text-body">
                            등록된 플랫폼 관리자가 없습니다.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </main>

        <footer className="text-center text-[10px] tracking-wide text-slate-500">
          © 2026 SecuFlow · Platform Administration
        </footer>
      </div>
    </div>
  );
}

function AdminEditor({
  editor,
  onCancel,
  onSaved,
}: {
  editor: { mode: 'new' } | { mode: 'edit'; admin: PlatformAdmin };
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const target = editor.mode === 'edit' ? editor.admin : null;
  const [email, setEmail] = useState(target?.email ?? '');
  const [name, setName] = useState(target?.name ?? '');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<PlatformAdminRole>(target?.role ?? 'ADMIN');
  const [status, setStatus] = useState<PlatformAdminStatus>(target?.status ?? 'ACTIVE');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (editor.mode === 'new') {
        await createPlatformAdmin({ email, name, password, role });
      } else {
        await updatePlatformAdmin(editor.admin.id, {
          email,
          name,
          role,
          status,
          ...(password ? { password } : {}),
        });
      }
      await onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="rounded-xl border border-white/10 bg-surface p-5 text-ink shadow-2xl"
    >
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-sm font-bold text-ink">
          {editor.mode === 'new' ? '관리자 추가' : `${target?.name ?? ''} 관리자 수정`}
        </h3>
        <button
          type="button"
          onClick={onCancel}
          aria-label="편집 닫기"
          className="rounded-md p-1.5 text-muted hover:bg-line-soft hover:text-body"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-semibold text-body-strong">
          이메일
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-line px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
          />
        </label>
        <label className="block text-xs font-semibold text-body-strong">
          이름
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-line px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
          />
        </label>
        <label className="block text-xs font-semibold text-body-strong">
          역할
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as PlatformAdminRole)}
            className="mt-1.5 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
          >
            <option value="ADMIN">관리자 (ADMIN)</option>
            <option value="SUPER_ADMIN">최고 관리자 (SUPER_ADMIN)</option>
          </select>
        </label>
        {editor.mode === 'edit' ? (
          <label className="block text-xs font-semibold text-body-strong">
            상태
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as PlatformAdminStatus)}
              className="mt-1.5 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
            >
              <option value="ACTIVE">활성</option>
              <option value="DISABLED">비활성</option>
            </select>
          </label>
        ) : (
          <label className="block text-xs font-semibold text-body-strong">
            초기 비밀번호
            <input
              type="password"
              required
              minLength={12}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="12자 이상"
              className="mt-1.5 w-full rounded-lg border border-line px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
            />
          </label>
        )}
        {editor.mode === 'edit' && (
          <label className="block text-xs font-semibold text-body-strong sm:col-span-2">
            비밀번호 재설정 (선택)
            <input
              type="password"
              minLength={12}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="변경할 때만 입력 (12자 이상, 변경 시 기존 세션 폐기)"
              className="mt-1.5 w-full rounded-lg border border-line px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
            />
          </label>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
          {error}
        </p>
      )}
      <div className="mt-4 flex items-center gap-2">
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-60"
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          {busy ? '저장 중...' : '저장'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-line px-4 py-2 text-xs font-semibold text-body hover:bg-canvas"
        >
          취소
        </button>
      </div>
    </form>
  );
}

function PasswordPanel({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 12) {
      setError('새 비밀번호는 12자 이상이어야 합니다.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('새 비밀번호와 확인이 일치하지 않습니다.');
      return;
    }
    setBusy(true);
    try {
      const res = await changePlatformAdminPassword(oldPassword, newPassword);
      setDone(res.message ?? '비밀번호가 변경되었습니다. 다시 로그인해 주세요.');
      setTimeout(onChanged, 1200);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="rounded-xl border border-white/10 bg-surface p-5 text-ink shadow-2xl"
    >
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-sm font-bold text-ink">내 비밀번호 변경</h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="비밀번호 변경 닫기"
          className="rounded-md p-1.5 text-muted hover:bg-line-soft hover:text-body"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-xs font-semibold text-body-strong">
          현재 비밀번호
          <input
            type="password"
            required
            value={oldPassword}
            onChange={(e) => setOldPassword(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-line px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
          />
        </label>
        <label className="block text-xs font-semibold text-body-strong">
          새 비밀번호
          <input
            type="password"
            required
            minLength={12}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-line px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
          />
        </label>
        <label className="block text-xs font-semibold text-body-strong">
          새 비밀번호 확인
          <input
            type="password"
            required
            minLength={12}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-line px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
          {error}
        </p>
      )}
      {done && (
        <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-700">
          {done}
        </p>
      )}
      <button
        type="submit"
        disabled={busy || Boolean(done)}
        className="mt-4 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-60"
      >
        {busy ? '변경 중...' : '비밀번호 변경'}
      </button>
    </form>
  );
}
