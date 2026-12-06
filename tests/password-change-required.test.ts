// P0 임시 비밀번호 강제 변경 회귀 테스트:
// 관리자가 재설정한 비밀번호로 로그인한 사용자는 내설정에서 바꾸기 전까지 다른 API를 쓸 수 없다.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedOwner } from './owner-seed.ts';

// store.ts/server.ts 모듈 초기화 전에 환경을 고정한다(다른 테스트와 상태 격리).
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'secuflow-pwflag-test-'));
process.env.SECUFLOW_DATA_DIR = tmpData;
process.env.SESSION_SECRET = 'c'.repeat(48);
// Prisma Client는 .env를 자동 로드하므로, 테스트가 원격 DB·운영 비밀값에 접속하지 않도록 차단한다.
process.env.DATABASE_URL = '';
process.env.OWNER_BOOTSTRAP_TOKEN = '';
process.env.PLATFORM_ADMIN_EMAIL = '';
process.env.PLATFORM_ADMIN_PASSWORD = '';
process.env.ALLOW_PUBLIC_SIGNUP = 'true'; // 기존 회귀 테스트는 공개 가입 흐름을 사용한다
process.env.VERCEL = '1'; // import 시 3000번 포트 자동 기동 방지
const seededOwner = seedOwner(tmpData);

const serverModule = await import('../server.ts');
const app = await serverModule.createApiApp();
const httpServer = app.listen(0, '127.0.0.1');
await new Promise<void>((resolve) => httpServer.once('listening', () => resolve()));
const address = httpServer.address();
if (!address || typeof address === 'string') throw new Error('테스트 서버 주소를 가져올 수 없습니다.');
const base = `http://127.0.0.1:${address.port}`;

after(() => { httpServer.close(); });

async function api(method: string, route: string, body?: unknown, token?: string) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

const PASSWORD = 'TestPassword!2026';
const TEMP_PASSWORD = 'TempPassword!2026';
const NEW_PASSWORD = 'NewPassword!2026';

// OWNER 로그인 (관리자 계정은 seedOwner가 직접 기록한다)
const ownerRes = await api('POST', '/api/auth/session', {
  email: seededOwner.email,
  password: seededOwner.password,
});
if (ownerRes.status !== 200) throw new Error(`OWNER 로그인 실패: ${JSON.stringify(ownerRes.json)}`);
const ownerToken = ownerRes.json.token as string;

// 관리자가 초기 비밀번호를 발급한 임직원 생성
const created = await api('POST', '/api/members', {
  name: '이임시', email: 'temp@pwflag-test.co.kr', dept: '영업팀', roleTitle: '주임',
  rbacRole: 'VIEWER', password: TEMP_PASSWORD,
}, ownerToken);
if (created.status !== 201) throw new Error(`임직원 생성 실패: ${JSON.stringify(created.json)}`);
const createdMember = created.json.member as { id: string; mustChangePassword?: boolean };
const memberId = createdMember.id;
// 신규 생성 시 초기 비밀번호 발급은 기존 동작을 유지(강제 플래그 없음) — 기존 회귀 테스트 호환
assert.notEqual(createdMember.mustChangePassword, true);

// 관리자가 비밀번호를 재설정하면 임시 자격증명으로 표시된다
const reset = await api('PUT', `/api/members/${memberId}`, {
  name: '이임시', email: 'temp@pwflag-test.co.kr', dept: '영업팀', roleTitle: '주임',
  rbacRole: 'VIEWER', status: '재직중', password: TEMP_PASSWORD,
}, ownerToken);
if (reset.status !== 200) throw new Error(`비밀번호 재설정 실패: ${JSON.stringify(reset.json)}`);
const resetMember = reset.json.member as { mustChangePassword?: boolean };

// 재설정된 비밀번호로 로그인
const login = await api('POST', '/api/auth/session', {
  email: 'temp@pwflag-test.co.kr', password: TEMP_PASSWORD,
});
if (login.status !== 200) throw new Error(`임시 비밀번호 로그인 실패: ${JSON.stringify(login.json)}`);
const memberToken = login.json.token as string;
const sessionMember = login.json.member as { mustChangePassword?: boolean };

test('관리자가 재설정한 비밀번호는 공개 멤버 객체에 강제 변경 플래그를 노출한다', () => {
  assert.equal(resetMember.mustChangePassword, true);
  assert.equal(sessionMember.mustChangePassword, true);
});

test('임시 비밀번호 상태에서는 다른 API가 PASSWORD_CHANGE_REQUIRED로 차단되고 워크스페이스만 허용된다', async () => {
  const blocked = await api('GET', '/api/departments', undefined, memberToken);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json.code, 'PASSWORD_CHANGE_REQUIRED');

  const allowed = await api('GET', '/api/workspace', undefined, memberToken);
  assert.equal(allowed.status, 200);
});

test('내설정에서 비밀번호를 바꾸면 플래그가 해제되어 정상적으로 API를 사용할 수 있다', async () => {
  const changed = await api('POST', '/api/auth/password', {
    oldPassword: TEMP_PASSWORD, newPassword: NEW_PASSWORD,
  }, memberToken);
  assert.equal(changed.status, 200);
  assert.equal(changed.json.ok, true);

  const afterChange = await api('POST', '/api/auth/session', {
    email: 'temp@pwflag-test.co.kr', password: NEW_PASSWORD,
  });
  assert.equal(afterChange.status, 200);
  assert.equal((afterChange.json.member as { mustChangePassword?: boolean }).mustChangePassword, false);

  const assets = await api('GET', '/api/departments', undefined, memberToken);
  assert.equal(assets.status, 200);
});

test('관리자 재발급 비밀번호도 강제 변경 플래그를 다시 설정한다', async () => {
  const updated = await api('PUT', `/api/members/${memberId}`, {
    name: '이임시', email: 'temp@pwflag-test.co.kr', dept: '영업팀', roleTitle: '주임',
    rbacRole: 'VIEWER', status: '재직중', password: 'ResetPassword!2026',
  }, ownerToken);
  assert.equal(updated.status, 200);
  assert.equal((updated.json.member as { mustChangePassword?: boolean }).mustChangePassword, true);

  // 토큰 버전이 올라가므로 기존 토큰은 만료 전에도 즉시 폐기된다.
  const revoked = await api('GET', '/api/departments', undefined, memberToken);
  assert.equal(revoked.status, 401);
  assert.equal(revoked.json.code, 'SESSION_REVOKED');

  // 새 비밀번호로 재로그인하면 임시 자격증명이므로 변경 전까지는 403이 유지된다.
  const relogin = await api('POST', '/api/auth/session', {
    email: 'temp@pwflag-test.co.kr', password: 'ResetPassword!2026',
  });
  assert.equal(relogin.status, 200);
  const blocked = await api('GET', '/api/departments', undefined, relogin.json.token as string);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json.code, 'PASSWORD_CHANGE_REQUIRED');
});
