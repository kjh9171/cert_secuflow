// P5 보고·증적 통합 테스트: 권한 차단 / 부서별 KPI / 개인정보 마스킹 / 재현 가능한 해시
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedOwner } from './owner-seed.ts';

const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'secuflow-report-test-'));
process.env.SECUFLOW_DATA_DIR = tmpData;
process.env.SESSION_SECRET = 'i'.repeat(48);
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

const PASSWORD = 'Report!2026Secure';
const owner = await api('POST', '/api/auth/session', {
  email: seededOwner.email,
  password: seededOwner.password,
});
const ownerToken = owner.json.token as string;
if (owner.status !== 200) throw new Error(`OWNER 로그인 실패: ${JSON.stringify(owner.json)}`);

const auditor = await api('POST', '/api/members', {
  name: '이감사', email: 'auditor@report-test.co.kr', dept: '감사팀', roleTitle: '감사',
  rbacRole: 'AUDITOR', password: PASSWORD,
}, ownerToken);
const auditorLogin = await api('POST', '/api/auth/session', { email: 'auditor@report-test.co.kr', password: PASSWORD });
const auditorToken = auditorLogin.json.token as string;
assert.ok(auditor.json.member);

const viewer = await api('POST', '/api/auth/signup', {
  name: '박열람', email: 'viewer@report-test.co.kr', password: PASSWORD, dept: '영업팀',
});
const viewerToken = viewer.json.token as string;

test('P5 - 보안운영 보고는 권한자만 조회할 수 있다', async () => {
  const forbidden = await api('GET', '/api/reports/security-operations', undefined, viewerToken);
  assert.equal(forbidden.status, 403);
  const res = await api('GET', '/api/reports/security-operations?from=2026-01-01&to=2026-12-31', undefined, ownerToken);
  assert.equal(res.status, 200);
  const report = res.json.report as {
    criteria: { from: string; to: string; dataAsOf: string };
    kpi: Record<string, number>;
    departmentSummary: Array<{ name: string; memberCount: number }>;
  };
  assert.equal(report.criteria.from, '2026-01-01');
  assert.ok(report.criteria.dataAsOf);
  assert.ok('checklistOverdue' in report.kpi && 'pendingApprovals' in report.kpi, '위험·미결 KPI 존재');
  assert.ok(report.departmentSummary.some((d) => d.name === '보안팀'));

  const auditorRes = await api('GET', '/api/reports/security-operations', undefined, auditorToken);
  assert.equal(auditorRes.status, 200, '감사자도 조회 가능');
});

test('P5 - 감사 증적은 감사자/Owner만 내보낼 수 있다', async () => {
  const forbidden = await api('GET', '/api/reports/evidence-export', undefined, viewerToken);
  assert.equal(forbidden.status, 403);
  const res = await api('GET', '/api/reports/evidence-export', undefined, auditorToken);
  assert.equal(res.status, 200);
  const payload = res.json.payload as {
    documentNo: string; dataAsOf: string; auditVerification: { ok: boolean };
    events: Array<{ actorName: string; detail: string; hash: string }>;
  };
  assert.ok(payload.documentNo.includes('EVD'));
  assert.equal(payload.auditVerification.ok, true, '감사 체인 무결성');
  assert.ok(payload.events.length > 0);
  assert.ok(payload.events.every((e) => e.hash.length === 64), '각 이벤트 해시 포함');
});

test('P5 - 증적 내보내기에서 이메일·전화 등 개인정보가 마스킹된다', async () => {
  // 감사 로그에 이메일이 포함되도록 일부러 이메일이 담긴 결재를 생성
  await api('POST', '/api/approvals', {
    type: 'ACCESS_GRANT', title: 'owner@report-test.co.kr 계정 권한 요청', reason: '마스킹 검증용',
  }, ownerToken);
  const res = await api('GET', '/api/reports/evidence-export', undefined, ownerToken);
  const raw = JSON.stringify(res.json);
  assert.ok(!raw.includes('owner@report-test.co.kr'), '이메일 로컬파트 노출 금지');
  assert.ok(!raw.includes('auditor@report-test.co.kr'), '감사자 이메일 노출 금지');
  assert.ok(!raw.includes('010-'), '전화번호 패턴 노출 금지');
  assert.ok(raw.includes('***@') || !raw.includes('@report-test.co.kr'), '이메일이 마스킹되거나 미포함');
});

test('P5 - 같은 조건의 재조회는 동일한 기준시점을 재현한다', async () => {
  const first = await api('GET', '/api/reports/security-operations?from=2026-01-01', undefined, ownerToken);
  const second = await api('GET', '/api/reports/security-operations?from=2026-01-01', undefined, ownerToken);
  const a = first.json.report as { criteria: { from: string; to: string } };
  const b = second.json.report as { criteria: { from: string; to: string } };
  assert.equal(a.criteria.from, b.criteria.from);
  assert.equal(a.criteria.to, b.criteria.to);
});
