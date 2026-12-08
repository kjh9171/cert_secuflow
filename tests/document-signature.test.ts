// 공식 문서 전자서명 워크플로 테스트: 초안 발행 → 기안자 서명·상신 → 승인자 서명(일자) → 승인/반려
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedOwner } from './owner-seed.ts';

const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'secuflow-doc-sign-'));
process.env.SECUFLOW_DATA_DIR = tmpData;
process.env.SESSION_SECRET = 'd'.repeat(48);
// Prisma Client는 .env를 자동 로드하므로, 테스트가 원격 DB·운영 비밀값에 접속하지 않도록 차단한다.
process.env.DATABASE_URL = '';
process.env.OWNER_BOOTSTRAP_TOKEN = '';
process.env.PLATFORM_ADMIN_EMAIL = '';
process.env.PLATFORM_ADMIN_PASSWORD = '';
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
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

const PASSWORD = 'DocSign!2026x';
const owner = await api('POST', '/api/auth/session', {
  email: seededOwner.email,
  password: seededOwner.password,
});
if (owner.status !== 200) throw new Error(`OWNER 로그인 실패: ${JSON.stringify(owner.json)}`);
const ownerToken = owner.json.token as string;

// 승인자(SECURITY_ADMIN) 계정을 OWNER가 발급한다.
const approver = await api('POST', '/api/members', {
  name: '박승인',
  email: 'approver@doc-test.co.kr',
  dept: '보안팀',
  roleTitle: '팀장',
  rbacRole: 'SECURITY_ADMIN',
  password: PASSWORD,
}, ownerToken);
assert.ok(approver.status === 201 || approver.status === 200, JSON.stringify(approver.json));
const approverId = (approver.json.member as { id: string }).id;
const approverLogin = await api('POST', '/api/auth/session', {
  email: 'approver@doc-test.co.kr',
  password: PASSWORD,
});
const approverToken = approverLogin.json.token as string;

// 열람자(공개 가입) 계정
const viewer = await api('POST', '/api/auth/signup', {
  name: '이사원', email: 'viewer@doc-test.co.kr', password: PASSWORD, dept: '영업팀',
});
const viewerToken = viewer.json.token as string;

test('기안자 서명·상신 후 지정 승인자만 승인할 수 있고 승인 일자가 기록된다', async () => {
  const issued = await api('POST', '/api/documents/ASSET/issue', {}, ownerToken);
  assert.equal(issued.status, 201);
  const doc = issued.json.issued as { id: string; approvalStatus?: string };
  assert.equal(doc.approvalStatus, 'DRAFT');
  const docId = doc.id;

  // 승인자 미지정 → 422
  const noApprover = await api('POST', `/api/documents/${docId}/sign-draft`, {
    signature: '김종환',
  }, ownerToken);
  assert.equal(noApprover.status, 422);

  // 서명 누락 → 400
  const noSignature = await api('POST', `/api/documents/${docId}/sign-draft`, {
    signature: '', approverId,
  }, ownerToken);
  assert.equal(noSignature.status, 400);

  // 정상 상신
  const signed = await api('POST', `/api/documents/${docId}/sign-draft`, {
    signature: '김종환', approverId,
  }, ownerToken);
  assert.equal(signed.status, 200);
  const signedDoc = signed.json.issued as {
    approvalStatus: string;
    approverId: string;
    drafter: { signature: string; signedAt: string };
  };
  assert.equal(signedDoc.approvalStatus, 'PENDING_APPROVAL');
  assert.equal(signedDoc.approverId, approverId);
  assert.equal(signedDoc.drafter.signature, '김종환');
  assert.match(signedDoc.drafter.signedAt, /^\d{4}-\d{2}-\d{2}T/);

  // 지정되지 않은 사용자는 승인 불가
  const wrong = await api('POST', `/api/documents/${docId}/approve`, {
    signature: '이사원',
  }, viewerToken);
  assert.equal(wrong.status, 403);

  // 지정 승인자 승인 → APPROVED + 서명 일자 기록
  const approved = await api('POST', `/api/documents/${docId}/approve`, {
    signature: '박승인', comment: '내용 확인 완료',
  }, approverToken);
  assert.equal(approved.status, 200);
  const finalDoc = approved.json.issued as {
    approvalStatus: string;
    approver: { signature: string; signedAt: string; comment?: string };
  };
  assert.equal(finalDoc.approvalStatus, 'APPROVED');
  assert.equal(finalDoc.approver.signature, '박승인');
  assert.equal(finalDoc.approver.comment, '내용 확인 완료');
  assert.match(finalDoc.approver.signedAt, /^\d{4}-\d{2}-\d{2}T/);

  // 승인 완료 문서는 재승인 불가
  const again = await api('POST', `/api/documents/${docId}/approve`, {
    signature: '박승인',
  }, approverToken);
  assert.equal(again.status, 409);
});

test('반려는 서명과 사유가 필요하고 상태가 REJECTED로 남는다', async () => {
  const issued = await api('POST', '/api/documents/RISK/issue', {}, ownerToken);
  const docId = (issued.json.issued as { id: string }).id;
  const signed = await api('POST', `/api/documents/${docId}/sign-draft`, {
    signature: '김종환', approverId,
  }, ownerToken);
  assert.equal(signed.status, 200);

  const noReason = await api('POST', `/api/documents/${docId}/reject`, {
    signature: '박승인',
  }, approverToken);
  assert.equal(noReason.status, 400);

  const rejected = await api('POST', `/api/documents/${docId}/reject`, {
    signature: '박승인', comment: '증적 누락',
  }, approverToken);
  assert.equal(rejected.status, 200);
  const doc = rejected.json.issued as {
    approvalStatus: string;
    rejection: { signature: string; comment?: string; signedAt: string };
  };
  assert.equal(doc.approvalStatus, 'REJECTED');
  assert.equal(doc.rejection.signature, '박승인');
  assert.equal(doc.rejection.comment, '증적 누락');
});

test('열람자는 문서를 발행·조회할 수 없다', async () => {
  const forbiddenIssue = await api('POST', '/api/documents/ASSET/issue', {}, viewerToken);
  assert.equal(forbiddenIssue.status, 403);
  const forbiddenList = await api('GET', '/api/documents', undefined, viewerToken);
  assert.equal(forbiddenList.status, 403);
});
