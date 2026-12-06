// 플랫폼 관리자 콘솔 API 클라이언트: 이용자 세션과 분리된 자체 Bearer 토큰을 사용한다.
import { ApiError } from './api';

export type PlatformAdminRole = 'SUPER_ADMIN' | 'ADMIN';
export type PlatformAdminStatus = 'ACTIVE' | 'DISABLED';

export interface PlatformAdmin {
  id: string;
  email: string;
  name: string;
  role: PlatformAdminRole;
  status: PlatformAdminStatus;
  mustChangePassword: boolean;
  lastLoginAt?: string;
  createdAt: string;
}

export interface PlatformAdminInput {
  email?: string;
  name?: string;
  password?: string;
  role?: PlatformAdminRole;
  status?: PlatformAdminStatus;
}

// 관리자 토큰은 이용자 토큰과 별도로 메모리에만 보관한다(저장소 사용 금지).
let adminToken: string | null = null;

export function setPlatformAdminToken(token: string | null): void {
  adminToken = token;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (adminToken) headers.Authorization = `Bearer ${adminToken}`;
  const res = await fetch(path, {
    ...init,
    headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      res.status,
      typeof data.code === 'string' ? data.code : 'REQUEST_FAILED',
      typeof data.message === 'string' ? data.message : '요청을 처리할 수 없습니다.'
    );
  }
  return data as T;
}

export async function platformAdminLogin(
  email: string,
  password: string
): Promise<{ admin: PlatformAdmin }> {
  const res = await request<{ token: string; admin: PlatformAdmin }>('/api/platform-admin/session', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  setPlatformAdminToken(res.token);
  return { admin: res.admin };
}

export async function platformAdminLogout(): Promise<void> {
  try {
    await request<{ ok: boolean }>('/api/platform-admin/logout', { method: 'POST' });
  } finally {
    setPlatformAdminToken(null);
  }
}

export function listPlatformAdmins(): Promise<{ admins: PlatformAdmin[] }> {
  return request('/api/platform-admin/admins');
}

export function createPlatformAdmin(input: Required<Pick<PlatformAdminInput, 'email' | 'name' | 'password'>> & {
  role?: PlatformAdminRole;
}): Promise<{ admin: PlatformAdmin }> {
  return request('/api/platform-admin/admins', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updatePlatformAdmin(
  id: string,
  input: PlatformAdminInput
): Promise<{ admin: PlatformAdmin }> {
  return request(`/api/platform-admin/admins/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deletePlatformAdmin(id: string): Promise<{ ok: boolean }> {
  return request(`/api/platform-admin/admins/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function changePlatformAdminPassword(
  oldPassword: string,
  newPassword: string
): Promise<{ ok: boolean; message?: string }> {
  return request('/api/platform-admin/password', {
    method: 'POST',
    body: JSON.stringify({ oldPassword, newPassword }),
  });
}
