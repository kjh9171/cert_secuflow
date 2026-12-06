// 가입 정책·세션 폐기 회귀 테스트:
// 공개 가입 기본 차단 / 가입은 항상 VIEWER / 플랫폼 관리자 콘솔 분리 / 로그아웃 즉시 폐기
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedOwner } from './owner-seed.ts';

// store.ts·server.ts 모듈 초기화 전에 환경을 고정한다(다른 테스트와 상태 격리).
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'secuflow-signup-test-'));
process.env.SECUFLOW_DATA_DIR = tmpData; // 실제 데이터와 섞이지 않도록 폴더를 지정한다
process.env.SESSION_SECRET = 'a'.repeat(48); // 32자 이상 서명 키를 주입한다
// Prisma Client는 .env를 자동 로드하므로, 테스트가 원격 DB·운영 비밀값에 접속하지 않도록 차단한다.
process.env.DATABASE_URL = '';
process.env.OWNER_BOOTSTRAP_TOKEN = '';
process.env.PLATFORM_ADMIN_EMAIL = '';
process.env.PLATFORM_ADMIN_PASSWORD = '';
process.env.VERCEL = '1'; // 운영과 같은 보호 경로를 타도록 표시한다(포트 자동 기동도 막는다)
process.env.ALLOW_PUBLIC_SIGNUP = ''; // 기본(허용) 정책을 사용한다
const seededOwner = seedOwner(tmpData, { email: 'owner@policy.test', password: 'Signup!Policy2026' });

const { createApiApp } = await import('../server.ts'); // 환경변수 설정 뒤에 앱을 불러온다
const app = await createApiApp(); // 라우트가 등록된 앱을 만든다
const httpServer = app.listen(0, '127.0.0.1'); // 빈 포트에 임시 서버를 띄운다
await new Promise<void>((resolve) => httpServer.once('listening', () => resolve())); // 기동 완료를 기다린다
const address = httpServer.address(); // 할당된 주소를 읽는다
if (!address || typeof address === 'string') throw new Error('테스트 서버 주소 오류'); // 주소 형식이 다르면 중단한다
const base = `http://127.0.0.1:${address.port}`; // 요청 기준 URL을 만든다
after(() => httpServer.close()); // 테스트가 끝나면 서버를 닫는다

async function api(method: string, route: string, body?: unknown, token?: string) { // JSON API 호출 도우미
  const res = await fetch(`${base}${route}`, { // 실제 HTTP 요청을 보낸다
    method, // HTTP 메서드를 지정한다
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, // 토큰이 있으면 Bearer를 붙인다
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), // 본문이 있을 때만 직렬화해 보낸다
  }); // 요청 종료
  return { status: res.status, json: (await res.json()) as Record<string, unknown> }; // 상태와 JSON을 함께 돌려준다
} // 도우미 종료

const PASSWORD = 'Signup!Policy2026'; // 12자 이상 테스트 비밀번호다

test('ALLOW_PUBLIC_SIGNUP=false 이면 회원가입이 403으로 차단된다', async () => { // 킬 스위치 검증
  process.env.ALLOW_PUBLIC_SIGNUP = 'false';
  try {
    const res = await api('POST', '/api/auth/signup', {
      name: '외부인', email: 'stranger@policy.test', password: PASSWORD, dept: '?',
    });
    assert.equal(res.status, 403); // 차단되어야 한다
    assert.equal(res.json.code, 'SIGNUP_DISABLED'); // 원인 코드가 명확해야 한다
  } finally {
    process.env.ALLOW_PUBLIC_SIGNUP = '';
  }
});

test('가입 API는 OWNER를 만들 수 없고 항상 VIEWER로 생성한다 (공개 가입 허용 시)', async () => { // 권한 상승 차단
  process.env.ALLOW_PUBLIC_SIGNUP = 'true';
  try {
    const res = await api('POST', '/api/auth/signup', {
      name: '이용자', email: 'viewer@policy.test', password: PASSWORD, dept: '영업팀',
      rbacRole: 'OWNER', // 클라이언트가 특권 역할을 요청해도
      bootstrapToken: 'b'.repeat(40), // 임의의 등록 코드를 보내도
    });
    assert.equal(res.status, 201);
    assert.equal((res.json.member as { rbacRole: string }).rbacRole, 'VIEWER'); // VIEWER로 제한되어야 한다
  } finally {
    delete process.env.ALLOW_PUBLIC_SIGNUP;
  }
});

test('플랫폼 관리자 콘솔은 별도 저장소에서 관리자를 인증·관리한다', async () => { // 신뢰 경계 분리
  process.env.PLATFORM_ADMIN_EMAIL = 'platform@policy.test';
  process.env.PLATFORM_ADMIN_PASSWORD = 'Platform!2026';
  const { createApiApp: createAdminApp } = await import('../server.ts');
  const adminApp = await createAdminApp();
  const adminServer = adminApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => adminServer.once('listening', () => resolve()));
  const addr = adminServer.address();
  if (!addr || typeof addr === 'string') throw new Error('테스트 서버 주소 오류');
  const adminBase = `http://127.0.0.1:${addr.port}`;
  try {
    const loginRes = await fetch(`${adminBase}/api/platform-admin/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'platform@policy.test', password: 'Platform!2026' }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson = (await loginRes.json()) as { token: string; admin: { role: string } };
    assert.equal(loginJson.admin.role, 'SUPER_ADMIN');

    // 관리자 토큰은 이용자/테넌트 API에 사용할 수 없다.
    const workspaceRes = await fetch(`${adminBase}/api/workspace`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    assert.equal(workspaceRes.status, 401);

    // 관리자 목록 조회 + 신규 관리자 생성
    const listRes = await fetch(`${adminBase}/api/platform-admin/admins`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    assert.equal(listRes.status, 200);
    const createRes = await fetch(`${adminBase}/api/platform-admin/admins`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginJson.token}` },
      body: JSON.stringify({ email: 'ops@policy.test', name: '운영 관리자', password: 'OpsAdmin!2026', role: 'ADMIN' }),
    });
    assert.equal(createRes.status, 201);
  } finally {
    adminServer.close();
    delete process.env.PLATFORM_ADMIN_EMAIL;
    delete process.env.PLATFORM_ADMIN_PASSWORD;
  }
});

test('로그아웃하면 같은 토큰이 서버에서 즉시 폐기된다', async () => { // 세션 폐기 검증
  const login = await api('POST', '/api/auth/session', { email: seededOwner.email, password: seededOwner.password }); // 로그인해 토큰을 받는다
  const token = login.json.token as string; // 발급된 토큰을 꺼낸다
  assert.equal((await api('GET', '/api/workspace', undefined, token)).status, 200); // 로그아웃 전에는 조회된다
  assert.equal((await api('POST', '/api/auth/logout', {}, token)).status, 200); // 로그아웃을 호출한다
  const reused = await api('GET', '/api/workspace', undefined, token); // 같은 토큰으로 다시 조회한다
  assert.equal(reused.status, 401); // 만료 전이어도 거부되어야 한다
  assert.equal(reused.json.code, 'SESSION_REVOKED'); // 폐기 사유 코드를 돌려줘야 한다
}); // 테스트 종료
