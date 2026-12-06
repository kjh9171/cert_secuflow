// P1 조직·임직원 관리 통합 테스트: 부서 CRUD / 조직도 연결 / 이력 이벤트 / 자기승인 방지 / 권한 차단
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedOwner } from './owner-seed.ts';

// store.ts/server.ts의 모듈 레벨 초기화 전에 환경을 고정한다.
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'secuflow-org-test-'));
process.env.SECUFLOW_DATA_DIR = tmpData;
process.env.SESSION_SECRET = 'a'.repeat(48);
// Prisma Client는 .env를 자동 로드하므로, 테스트가 원격 DB·운영 비밀값에 접속하지 않도록 차단한다.
process.env.DATABASE_URL = '';
process.env.OWNER_BOOTSTRAP_TOKEN = '';
process.env.PLATFORM_ADMIN_EMAIL = '';
process.env.PLATFORM_ADMIN_PASSWORD = '';
process.env.ALLOW_PUBLIC_SIGNUP = 'true'; // 기존 회귀 테스트는 공개 가입 흐름을 사용한다
process.env.VERCEL = '1'; // import 시 3000번 포트 자동 기동 방지
// owner가 소속된 부서를 미리 만들어 두어야 '보안팀' 신규 생성(201)을 검증할 수 있다.
const seededOwner = seedOwner(tmpData, { dept: '경영팀' });

const serverModule = await import('../server.ts');
const store = await import('../server/store.ts');
const app = await serverModule.createApiApp();
const httpServer = app.listen(0, '127.0.0.1');
await new Promise<void>((resolve) => httpServer.once('listening', () => resolve()));
const address = httpServer.address();
if (!address || typeof address === 'string') throw new Error('테스트 서버 주소를 가져올 수 없습니다.');
const base = `http://127.0.0.1:${address.port}`;

after(() => {
  httpServer.close();
});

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

// OWNER 로그인: 관리자 계정은 seedOwner가 워크스페이스 상태에 직접 기록한다
// (이용자 가입으로는 OWNER를 만들 수 없다).
const signup = await api('POST', '/api/auth/session', {
  email: seededOwner.email,
  password: seededOwner.password,
});
if (signup.status !== 200) throw new Error(`OWNER 로그인 실패: ${JSON.stringify(signup.json)}`);
const ownerToken = signup.json.token as string;
const ownerId = (signup.json.member as { id: string }).id;

// 일반 VIEWER 계정(공개 가입)
const viewer = await api('POST', '/api/auth/signup', {
  name: '이열람', email: 'viewer@org-test.co.kr', password: PASSWORD, dept: '영업팀',
});
if (viewer.status !== 201) throw new Error(`VIEWER 가입 실패: ${JSON.stringify(viewer.json)}`);
const viewerToken = viewer.json.token as string;

test('P1 - 부서 조회는 인증된 전 역할에게 허용된다', async () => {
  const ownerRes = await api('GET', '/api/departments', undefined, ownerToken);
  const viewerRes = await api('GET', '/api/departments', undefined, viewerToken);
  assert.equal(ownerRes.status, 200);
  assert.equal(viewerRes.status, 200);
  assert.ok(Array.isArray(ownerRes.json.departments));
});

test('P1 - 부서 CRUD는 OWNER만 가능하고 VIEWER는 거부된다', async () => {
  const forbidden = await api('POST', '/api/departments', { name: '무단생성팀' }, viewerToken);
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.json.code, 'FORBIDDEN');

  const created = await api('POST', '/api/departments', { name: '보안팀' }, ownerToken);
  assert.equal(created.status, 201);
  const dept = created.json.department as { id: string; name: string };
  assert.equal(dept.name, '보안팀');

  const dup = await api('POST', '/api/departments', { name: '보안팀' }, ownerToken);
  assert.equal(dup.status, 409);
  assert.equal(dup.json.code, 'DUPLICATE_DEPARTMENT');

  const child = await api('POST', '/api/departments', { name: '침해대응팀', parentId: dept.id }, ownerToken);
  assert.equal(child.status, 201);
  const childDept = child.json.department as { id: string; parentId?: string };
  assert.equal(childDept.parentId, dept.id);

  const circular = await api('PUT', `/api/departments/${childDept.id}`, { parentId: childDept.id }, ownerToken);
  assert.equal(circular.status, 400);
  assert.equal(circular.json.code, 'CIRCULAR_PARENT');
});

test('P1 - 임직원 등록 시 부서 연결과 입사(onboard) 이력이 기록된다', async () => {
  const members = await api('GET', '/api/workspace', undefined, ownerToken);
  const departments = members.json.departments as Array<{ id: string; name: string }>;
  const securityDept = departments.find((d) => d.name === '보안팀')!;
  assert.ok(securityDept, '보안팀 부서가 존재한다');

  const created = await api('POST', '/api/members', {
    name: '박대리', email: 'park@org-test.co.kr', dept: '보안팀', roleTitle: '보안담당자',
    rbacRole: 'ASSET_OWNER', password: PASSWORD, departmentId: securityDept.id,
  }, ownerToken);
  assert.equal(created.status, 201);
  const member = created.json.member as { id: string; history?: Array<{ kind: string }> };
  assert.ok(member.history?.some((h) => h.kind === 'onboard'), '입사 이력이 존재한다');
  assert.ok(!JSON.stringify(created.json).includes('passwordHash'), '비밀번호 해시가 응답에 노출되지 않는다');
});

test('P1 - 부서 이동 시 전후 이력과 감사 로그가 기록되고 조직도 연결이 갱신된다', async () => {
  const workspace = await api('GET', '/api/workspace', undefined, ownerToken);
  const departments = workspace.json.departments as Array<{ id: string; name: string }>;
  const child = departments.find((d) => d.name === '침해대응팀')!;
  const members = workspace.json.members as Array<{ id: string; email: string; name: string }>;
  const target = members.find((m) => m.email === 'park@org-test.co.kr')!;

  const res = await api('PUT', `/api/members/${target.id}`, {
    name: target.name, email: target.email, dept: '침해대응팀', roleTitle: '보안담당자',
    rbacRole: 'ASSET_OWNER', departmentId: child.id,
  }, ownerToken);
  assert.equal(res.status, 200);
  const updated = res.json.member as { history?: Array<{ kind: string; from?: string; to: string }> };
  assert.ok(updated.history?.some((h) => h.kind === 'transfer' && h.from === '보안팀' && h.to === '침해대응팀'), '부서 이동 이력 전후값 검증');

  const auditWorkspace = await api('GET', '/api/workspace', undefined, ownerToken);
  const auditLogs = auditWorkspace.json.auditLogs as Array<{ type: string; detail: string }>;
  assert.ok(auditLogs.some((l) => l.type === '부서이동' && l.detail.includes('보안팀')), '부서이동 감사 로그 기록');
});

test('P0/P1 - 본인의 권한·상태 변경은 자기승인 방지로 차단된다', async () => {
  const workspace = await api('GET', '/api/workspace', undefined, ownerToken);
  const me = (workspace.json.members as Array<{ id: string }>).find((m) => m.id === ownerId)!;
  const res = await api('PUT', `/api/members/${me.id}`, {
    name: '김관리', email: 'owner@org-test.co.kr', dept: '경영팀', roleTitle: '대표',
    rbacRole: 'VIEWER',
  }, ownerToken);
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'SELF_APPROVAL_BLOCKED');
});

test('P1 - 임직원이 배정된 부서와 자식 부서는 삭제할 수 없다', async () => {
  const workspace = await api('GET', '/api/workspace', undefined, ownerToken);
  const departments = workspace.json.departments as Array<{ id: string; name: string }>;
  const security = departments.find((d) => d.name === '보안팀')!;
  const inUse = await api('DELETE', `/api/departments/${security.id}`, undefined, ownerToken);
  assert.equal(inUse.status, 409);
  assert.equal(inUse.json.code, 'DEPARTMENT_IN_USE');

  const empty = await api('POST', '/api/departments', { name: '임시팀' }, ownerToken);
  const emptyId = (empty.json.department as { id: string }).id;
  const deleted = await api('DELETE', `/api/departments/${emptyId}`, undefined, ownerToken);
  assert.equal(deleted.status, 200);
});

test('P1 - 기존 운영 데이터(부서 문자열만 있음)는 로드 시 부서 엔티티로 자동 보정된다', () => {
  const db = store.createInitialSeedDatabase();
  (db as unknown as { members: unknown[] }).members = [{
    id: 'LEGACY-1', name: '이전직원', email: 'legacy@co.kr', dept: '총무팀',
    roleTitle: '주임', rbacRole: 'VIEWER', status: '재직중',
  }];
  store.reconcileDepartments(db);
  assert.equal(db.departments.length, 1, '부서 엔티티가 자동 생성된다');
  assert.equal((db.members[0] as { departmentId?: string }).departmentId, db.departments[0].id, '임직원이 부서에 연결된다');
});
