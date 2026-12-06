// 최초 계정 부트스트랩 회귀 테스트:
// 빈 워크스페이스의 첫 가입만 OWNER로 허용하고, 이후 가입은 VIEWER로 제한한다.
// 공개 가입은 기본 허용이며 ALLOW_PUBLIC_SIGNUP=false 로 차단한다.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'secuflow-bootstrap-test-'));
process.env.SECUFLOW_DATA_DIR = tmpData;
process.env.SESSION_SECRET = 'k'.repeat(48);
// Prisma Client는 .env를 자동 로드하므로, 테스트가 원격 DB·운영 비밀값에 접속하지 않도록 차단한다.
process.env.DATABASE_URL = '';
process.env.OWNER_BOOTSTRAP_TOKEN = '';
process.env.PLATFORM_ADMIN_EMAIL = '';
process.env.PLATFORM_ADMIN_PASSWORD = '';
process.env.OWNER_BOOTSTRAP_TOKEN = 'owner-bootstrap-test-token-2026-12-06';
process.env.VERCEL = '1'; // 서버 자동 기동 차단
process.env.ALLOW_PUBLIC_SIGNUP = '';
delete process.env.PLATFORM_ADMIN_EMAIL;
delete process.env.PLATFORM_ADMIN_PASSWORD;

const { createApiApp } = await import('../server.ts');
const app = await createApiApp();
const httpServer = app.listen(0, '127.0.0.1');
await new Promise<void>((resolve) => httpServer.once('listening', () => resolve()));
const address = httpServer.address();
if (!address || typeof address === 'string') throw new Error('테스트 서버 주소 오류');
const base = `http://127.0.0.1:${address.port}`;
after(() => httpServer.close());

async function api(method: string, route: string, body?: unknown, token?: string) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

const PASSWORD = 'Bootstrap!2026';

test('최초 관리자 등록 코드를 누락하거나 틀리면 OWNER 생성을 거부한다', async () => {
  const missing = await api('POST', '/api/auth/signup', {
    name: '잘못된 최초 사용자',
    email: 'missing-token@bootstrap.test',
    password: PASSWORD,
    dept: '보안팀',
  });
  assert.equal(missing.status, 403);
  assert.equal(missing.json.code, 'OWNER_BOOTSTRAP_REQUIRED');

  const invalid = await api('POST', '/api/auth/signup', {
    name: '잘못된 코드 사용자',
    email: 'invalid-token@bootstrap.test',
    password: PASSWORD,
    dept: '보안팀',
    bootstrapToken: 'incorrect-bootstrap-token',
  });
  assert.equal(invalid.status, 403);
  assert.equal(invalid.json.code, 'OWNER_BOOTSTRAP_REQUIRED');
});

test('빈 워크스페이스의 첫 가입은 OWNER로 생성된다', async () => {
  const first = await api('POST', '/api/auth/signup', {
    name: '김최초',
    email: 'first@bootstrap.test',
    password: PASSWORD,
    dept: '보안팀',
    bootstrapToken: process.env.OWNER_BOOTSTRAP_TOKEN,
    rbacRole: 'OWNER',
  });
  assert.equal(first.status, 201);
  assert.equal((first.json.member as { rbacRole: string }).rbacRole, 'OWNER');

  // 가입 직후 발급된 자격증명으로 재로그인하고 보호된 워크스페이스 API까지 접근할 수 있어야 한다.
  const login = await api('POST', '/api/auth/session', {
    email: 'first@bootstrap.test',
    password: PASSWORD,
  });
  assert.equal(login.status, 200);
  assert.equal(typeof login.json.token, 'string');
  const workspace = await api('GET', '/api/workspace', undefined, login.json.token as string);
  assert.equal(workspace.status, 200);
});

test('잘못된 비밀번호는 일관된 401 응답을 반환한다', async () => {
  const failed = await api('POST', '/api/auth/session', {
    email: 'first@bootstrap.test',
    password: 'WrongPassword!2026',
  });
  assert.equal(failed.status, 401);
  assert.equal(failed.json.code, 'INVALID_CREDENTIALS');
});

test('두 번째 가입은 기본 허용되며 요청 역할과 무관하게 VIEWER다', async () => {
  const second = await api('POST', '/api/auth/signup', {
    name: '이두번',
    email: 'second@bootstrap.test',
    password: PASSWORD,
    dept: '영업팀',
    rbacRole: 'OWNER', // 특권 역할을 요청해도
  });
  assert.equal(second.status, 201);
  assert.equal((second.json.member as { rbacRole: string }).rbacRole, 'VIEWER'); // VIEWER로 제한
});

test('ALLOW_PUBLIC_SIGNUP=false 이면 이후 가입이 차단된다', async () => {
  process.env.ALLOW_PUBLIC_SIGNUP = 'false';
  try {
    const blocked = await api('POST', '/api/auth/signup', {
      name: '박세번',
      email: 'third@bootstrap.test',
      password: PASSWORD,
      dept: '개발팀',
    });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.code, 'SIGNUP_DISABLED');
  } finally {
    delete process.env.ALLOW_PUBLIC_SIGNUP;
  }
});
