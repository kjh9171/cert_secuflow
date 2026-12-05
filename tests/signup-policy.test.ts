// 가입 정책·세션 폐기 회귀 테스트:
// 공개 가입 기본 차단 / 최초 관리자 등록 코드 예외 / 로그아웃 즉시 폐기
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// store.ts·server.ts 모듈 초기화 전에 환경을 고정한다(다른 테스트와 상태 격리).
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'secuflow-signup-test-'));
process.env.SECUFLOW_DATA_DIR = tmpData; // 실제 데이터와 섞이지 않도록 폴더를 지정한다
process.env.SESSION_SECRET = 'a'.repeat(48); // 32자 이상 서명 키를 주입한다
process.env.OWNER_BOOTSTRAP_TOKEN = 'b'.repeat(40); // 최초 관리자 등록 코드를 주입한다
process.env.VERCEL = '1'; // 운영과 같은 보호 경로를 타도록 표시한다(포트 자동 기동도 막는다)
delete process.env.ALLOW_PUBLIC_SIGNUP; // 기본 정책(공개 가입 차단)을 검증하려고 값을 지운다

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

test('최초 관리자 등록 코드는 공개 가입 차단 상태에서도 동작한다', async () => { // 부트스트랩 예외 검증
  const owner = await api('POST', '/api/auth/signup', { // 등록 코드와 함께 가입을 시도한다
    name: '김관리', email: 'owner@policy.test', password: PASSWORD, dept: '보안팀', // 최초 관리자 정보다
    bootstrapToken: process.env.OWNER_BOOTSTRAP_TOKEN, // 서버에 설정된 등록 코드를 제출한다
  }); // 요청 종료
  assert.equal(owner.status, 201); // 가입이 성공해야 한다
  assert.equal((owner.json.member as { rbacRole: string }).rbacRole, 'OWNER'); // 권한은 OWNER여야 한다
}); // 테스트 종료

test('관리자가 있는 뒤에는 외부인의 공개 가입이 403으로 차단된다', async () => { // 기본 차단 검증
  const res = await api('POST', '/api/auth/signup', { // 등록 코드 없이 가입을 시도한다
    name: '외부인', email: 'stranger@policy.test', password: PASSWORD, dept: '?', // 임의 외부인 정보다
  }); // 요청 종료
  assert.equal(res.status, 403); // 차단되어야 한다
  assert.equal(res.json.code, 'SIGNUP_DISABLED'); // 원인 코드가 명확해야 한다
}); // 테스트 종료

test('로그아웃하면 같은 토큰이 서버에서 즉시 폐기된다', async () => { // 세션 폐기 검증
  const login = await api('POST', '/api/auth/session', { email: 'owner@policy.test', password: PASSWORD }); // 로그인해 토큰을 받는다
  const token = login.json.token as string; // 발급된 토큰을 꺼낸다
  assert.equal((await api('GET', '/api/workspace', undefined, token)).status, 200); // 로그아웃 전에는 조회된다
  assert.equal((await api('POST', '/api/auth/logout', {}, token)).status, 200); // 로그아웃을 호출한다
  const reused = await api('GET', '/api/workspace', undefined, token); // 같은 토큰으로 다시 조회한다
  assert.equal(reused.status, 401); // 만료 전이어도 거부되어야 한다
  assert.equal(reused.json.code, 'SESSION_REVOKED'); // 폐기 사유 코드를 돌려줘야 한다
}); // 테스트 종료
