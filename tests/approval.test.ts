// P3 공통 신청·결재 통합 테스트: 자기승인 방지 / 사유 필수 / 승인·실행 분리 / 재상신 / 취소
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedOwner } from './owner-seed.ts';

const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'secuflow-approval-test-'));
process.env.SECUFLOW_DATA_DIR = tmpData;
process.env.SESSION_SECRET = 'e'.repeat(48);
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

const PASSWORD = 'Approval!2026';
const owner = await api('POST', '/api/auth/session', {
  email: seededOwner.email,
  password: seededOwner.password,
});
const ownerToken = owner.json.token as string;
if (owner.status !== 200) throw new Error(`OWNER 로그인 실패: ${JSON.stringify(owner.json)}`);

// 신청자(VIEWER) 계정 추가 — OWNER가 임직원 등록
const applicant = await api('POST', '/api/members', {
  name: '이신청', email: 'user@approval-test.co.kr', dept: '영업팀', roleTitle: '사원',
  rbacRole: 'VIEWER', password: PASSWORD,
}, ownerToken);
const applicantId = (applicant.json.member as { id: string }).id;
const login = await api('POST', '/api/auth/session', { email: 'user@approval-test.co.kr', password: PASSWORD });
const applicantToken = login.json.token as string;

let requestId = '';

test('P3 - 신청서 초안 작성 및 제출 시 결재선이 생성된다', async () => {
  const created = await api('POST', '/api/approvals', {
    type: 'ACCESS_GRANT', title: 'CRM 시스템 조회권한 요청', reason: '거래처 조회 업무 필요',
    payload: { system: 'CRM', level: 'read' },
  }, applicantToken);
  assert.equal(created.status, 201);
  assert.equal((created.json.request as { status: string }).status, 'draft');
  requestId = (created.json.request as { id: string }).id;

  const submitted = await api('POST', `/api/approvals/${requestId}/submit`, {}, applicantToken);
  assert.equal(submitted.status, 200);
  const request = submitted.json.request as { status: string; currentStep: number };
  assert.equal(request.status, 'submitted');
  assert.equal(request.currentStep, 1);

  const list = await api('GET', '/api/approvals', undefined, ownerToken);
  const steps = list.json.steps as Array<{ requestId: string; approverId: string }>;
  assert.ok(steps.some((s) => s.requestId === requestId), '결재 단계가 생성됨');
});

test('P3 - 자기승인은 차단되고 반려·보완에는 사유가 필요하다', async () => {
  const selfApprove = await api('POST', `/api/approvals/${requestId}/decisions`, {
    decision: 'approve', comment: '본인 승인 시도',
  }, applicantToken);
  // 신청자는 지정 결재자가 아니므로 403(지정 결재자 아님)
  assert.equal(selfApprove.status, 403);

  const noReason = await api('POST', `/api/approvals/${requestId}/decisions`, {
    decision: 'reject',
  }, ownerToken);
  assert.equal(noReason.status, 400);
  assert.equal(noReason.json.code, 'REASON_REQUIRED');
});

test('P3 - 승인은 되어도 실제 상태는 completed가 아니며, 증적 없는 실행은 차단된다', async () => {
  const approved = await api('POST', `/api/approvals/${requestId}/decisions`, {
    decision: 'approve', comment: '업무 필요성 인정',
  }, ownerToken);
  assert.equal(approved.status, 200);
  assert.equal((approved.json.request as { status: string }).status, 'approved');

  const noEvidence = await api('POST', `/api/approvals/${requestId}/execute`, {}, ownerToken);
  assert.equal(noEvidence.status, 400);
  assert.equal(noEvidence.json.code, 'EVIDENCE_REQUIRED');

  const executed = await api('POST', `/api/approvals/${requestId}/execute`, {
    executionNote: 'CRM 조회권한 부여 완료 — 권한 부여 캡처 첨부',
  }, ownerToken);
  assert.equal(executed.status, 200);
  const request = executed.json.request as {
    status: string; executedBy?: string; executedAt?: string; executionNote?: string;
  };
  assert.equal(request.status, 'completed');
  assert.ok(request.executedAt && request.executedBy && request.executionNote);
});

test('P3 - 반려 후 보완 재상신 이력이 남고, 취소할 수 있다', async () => {
  const created = await api('POST', '/api/approvals', {
    type: 'ASSET_ISSUE', title: '노트북 지급 요청', reason: '신규 입사 장비 필요',
  }, applicantToken);
  const id = (created.json.request as { id: string }).id;
  await api('POST', `/api/approvals/${id}/submit`, {}, applicantToken);

  const rejected = await api('POST', `/api/approvals/${id}/decisions`, {
    decision: 'request_changes', comment: '자산번호 확인 필요',
  }, ownerToken);
  assert.equal(rejected.status, 200);
  assert.equal((rejected.json.request as { status: string }).status, 'changes_requested');

  const resubmitted = await api('POST', `/api/approvals/${id}/submit`, {}, applicantToken);
  assert.equal(resubmitted.status, 200);

  const events = await api('GET', '/api/approvals', undefined, applicantToken);
  const requestEvents = (events.json.events as Array<{ requestId: string; eventType: string }>)
    .filter((e) => e.requestId === id);
  assert.ok(requestEvents.some((e) => e.eventType === 'submit'), '재상신 이벤트 기록');
  assert.ok(requestEvents.some((e) => e.eventType === 'decide'), '결재 이벤트 기록');

  const cancelled = await api('POST', `/api/approvals/${id}/cancel`, {}, applicantToken);
  assert.equal(cancelled.status, 200);
  assert.equal((cancelled.json.request as { status: string }).status, 'cancelled');
});

test('P3 - 결재 이력이 감사 체인에 기록된다', async () => {
  const workspace = await api('GET', '/api/workspace', undefined, ownerToken);
  const logs = workspace.json.auditLogs as Array<{ type: string }>;
  assert.ok(logs.some((l) => l.type === '결재신청작성'));
  assert.ok(logs.some((l) => l.type === '결재신청제출'));
  assert.ok(logs.some((l) => l.type === '결재처리'));
  assert.ok(logs.some((l) => l.type === '결재실행완료'));
});
