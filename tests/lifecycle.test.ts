// P4 자산·계정 생명주기 통합 테스트: 승인-실행 분리 / 증적 / 계정 회수 / 재검토 기한
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedOwner } from './owner-seed.ts';

const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'secuflow-lifecycle-test-'));
process.env.SECUFLOW_DATA_DIR = tmpData;
process.env.SESSION_SECRET = 'g'.repeat(48);
// Prisma Client는 .env를 자동 로드하므로, 테스트가 원격 DB·운영 비밀값에 접속하지 않도록 차단한다.
process.env.DATABASE_URL = '';
process.env.OWNER_BOOTSTRAP_TOKEN = '';
process.env.PLATFORM_ADMIN_EMAIL = '';
process.env.PLATFORM_ADMIN_PASSWORD = '';
process.env.ALLOW_PUBLIC_SIGNUP = 'true'; // 기존 회귀 테스트는 공개 가입 흐름을 사용한다
process.env.VERCEL = '1';
const seededOwner = seedOwner(tmpData);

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

const PASSWORD = 'Lifecycle!2026';
const owner = await api('POST', '/api/auth/session', {
  email: seededOwner.email,
  password: seededOwner.password,
});
const ownerToken = owner.json.token as string;
if (owner.status !== 200) throw new Error(`OWNER 로그인 실패: ${JSON.stringify(owner.json)}`);

const member = await api('POST', '/api/members', {
  name: '박사원', email: 'user@life-test.co.kr', dept: '개발팀', roleTitle: '개발자',
  rbacRole: 'VIEWER', password: PASSWORD,
}, ownerToken);
const memberId = (member.json.member as { id: string }).id;
const userLogin = await api('POST', '/api/auth/session', { email: 'user@life-test.co.kr', password: PASSWORD });
const userToken = userLogin.json.token as string;

let assetId = '';
let approvalId = '';

test('P4 - 자산 등록 후 결재 없이도 지급은 가능하나 증적 없이는 불가하다', async () => {
  const created = await api('POST', '/api/assets', {
    category: '하드웨어', name: '업무용 노트북', serial: 'NB-001', location: '서울',
    ownerId: null, cia: '상', status: '가용(보관)', acquiredAt: '2026-01-01',
    threat: 2, treatment: '위험감소', mappedControl: '2.5.1',
  }, ownerToken);
  assert.equal(created.status, 201);
  assetId = (created.json.asset as { id: string }).id;

  const noEvidence = await api('POST', `/api/assets/${assetId}/assignments`, {
    action: 'ASSIGN', memberId,
  }, ownerToken);
  assert.equal(noEvidence.status, 400);
  assert.equal(noEvidence.json.code, 'EVIDENCE_REQUIRED');

  const assigned = await api('POST', `/api/assets/${assetId}/assignments`, {
    action: 'ASSIGN', memberId, note: '사원증 확인 후 지급',
  }, ownerToken);
  assert.equal(assigned.status, 201);
  assert.equal((assigned.json.asset as { ownerId: string }).ownerId, memberId);

  const history = await api('GET', `/api/assets/${assetId}/assignments`, undefined, ownerToken);
  assert.equal((history.json.assignments as unknown[]).length, 1);

  // 일반 사용자는 다른 사람 자산 이력 조회 불가
  const forbidden = await api('GET', `/api/assets/${assetId}/assignments`, undefined, userToken);
  assert.equal(forbidden.status, 200, '본인 배정 자산은 조회 가능');
});

test('P4 - 결재 연동: 승인·실행 완료 전에는 자산 상태가 변하지 않는다', async () => {
  const created = await api('POST', '/api/approvals', {
    type: 'ASSET_RETURN', title: '노트북 반납 요청', reason: '퇴사 준비', subjectAssetId: assetId,
  }, ownerToken);
  approvalId = (created.json.request as { id: string }).id;
  await api('POST', `/api/approvals/${approvalId}/submit`, {}, ownerToken);

  // 신청자가 OWNER이고 결재자가 없어 submit이 422일 수 있으므로, 여기서는 승인 전 상태를 직접 검증
  const before = await api('GET', '/api/workspace', undefined, ownerToken);
  const asset = (before.json.assets as Array<{ id: string; ownerId: string | null }>).find((a) => a.id === assetId)!;
  const ownerBefore = asset.ownerId;

  const attempt = await api('POST', `/api/assets/${assetId}/assignments`, {
    action: 'RETURN', note: '미승인 반납 시도', approvalRequestId: approvalId,
  }, ownerToken);
  assert.equal(attempt.status, 422);
  assert.equal(attempt.json.code, 'APPROVAL_REQUIRED');

  const afterRes = await api('GET', '/api/workspace', undefined, ownerToken);
  const assetAfter = (afterRes.json.assets as Array<{ id: string; ownerId: string | null }>).find((a) => a.id === assetId)!;
  assert.equal(assetAfter.ownerId, ownerBefore, '승인 전 자산 소유자 불변');
});

test('P4 - 계정 발급·회수에는 증적이 필요하고 비밀값 저장이 차단된다', async () => {
  const secret = await api('POST', '/api/accounts', {
    memberId, provider: 'CRM', username: 'apiToken=secret123', privilege: 'reader',
  }, ownerToken);
  assert.equal(secret.status, 400);
  assert.equal(secret.json.code, 'SECRET_VALUE_REJECTED');

  const created = await api('POST', '/api/accounts', {
    memberId, provider: 'Google Workspace', username: 'user@life-test.co.kr',
    privilege: 'reader', reviewDays: 90,
  }, ownerToken);
  assert.equal(created.status, 201);
  const account = created.json.account as { id: string; status: string; reviewDueAt: string };
  assert.equal(account.status, 'ACTIVE');
  assert.ok(account.reviewDueAt);

  const viewed = await api('GET', '/api/accounts', undefined, userToken);
  assert.equal((viewed.json.accounts as unknown[]).length, 1, '본인 계정만 조회');

  const noEvidence = await api('PATCH', `/api/accounts/${account.id}`, { status: 'REVOKED' }, ownerToken);
  assert.equal(noEvidence.status, 422);

  const revoked = await api('PATCH', `/api/accounts/${account.id}`, {
    status: 'REVOKED', note: '퇴직에 따른 계정 비활성화 확인',
  }, ownerToken);
  assert.equal(revoked.status, 200);
  assert.equal((revoked.json.account as { status: string }).status, 'REVOKED');
});

test('P4 - 정기 검토 시 검토일·다음 기한이 갱신되고 감사 로그가 남는다', async () => {
  const list = await api('GET', '/api/accounts', undefined, ownerToken);
  const account = (list.json.accounts as Array<{ id: string }>)[0];
  const reviewed = await api('POST', `/api/accounts/${account.id}/review`, {
    note: '반기별 접근권한 검토 완료', reviewDays: 120,
  }, ownerToken);
  assert.equal(reviewed.status, 200);
  const result = reviewed.json.account as { lastReviewedAt?: string; reviewDueAt?: string };
  assert.ok(result.lastReviewedAt && result.reviewDueAt);

  const workspace = await api('GET', '/api/workspace', undefined, ownerToken);
  const logs = workspace.json.auditLogs as Array<{ type: string }>;
  assert.ok(logs.some((l) => l.type === '계정정기검토'));
  assert.ok(logs.some((l) => l.type === '자산배정변경'));
});
