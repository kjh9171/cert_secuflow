// P2 보안 체크리스트 통합 테스트: 템플릿 → 인스턴스 → 태스크 / 증적 필수 / 담당자 권한 / 격리
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedOwner } from './owner-seed.ts';

const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'secuflow-checklist-test-'));
process.env.SECUFLOW_DATA_DIR = tmpData;
process.env.SESSION_SECRET = 'c'.repeat(48);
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

const PASSWORD = 'Checklist!2026';
const owner = await api('POST', '/api/auth/session', {
  email: seededOwner.email,
  password: seededOwner.password,
});
const ownerToken = owner.json.token as string;
if (owner.status !== 200) throw new Error(`OWNER 로그인 실패: ${JSON.stringify(owner.json)}`);

const viewer = await api('POST', '/api/auth/signup', {
  name: '이사원', email: 'member@check-test.co.kr', password: PASSWORD, dept: '영업팀',
});
const viewerToken = viewer.json.token as string;
const viewerId = (viewer.json.member as { id: string }).id;

test('P2 - 입사·이동·정기점검 템플릿이 시드로 제공된다', async () => {
  const res = await api('GET', '/api/checklists/templates', undefined, viewerToken);
  assert.equal(res.status, 200);
  const templates = res.json.templates as Array<{ category: string; enabled: boolean }>;
  const items = res.json.items as Array<{ templateId: string }>;
  assert.ok(templates.some((t) => t.category === 'ONBOARD' && t.enabled));
  assert.ok(templates.some((t) => t.category === 'TRANSFER' && t.enabled));
  assert.ok(templates.some((t) => t.category === 'PERIODIC' && t.enabled));
  assert.ok(items.length >= 15, '입사 9 + 이동 4 + 정기 4 항목 이상');
});

test('P2 - 템플릿 생성/수정은 관리자만 가능하다', async () => {
  const forbidden = await api('POST', '/api/checklists/templates', {
    category: 'ONBOARD', name: '무단템플릿', items: [],
  }, viewerToken);
  assert.equal(forbidden.status, 403);

  const created = await api('POST', '/api/checklists/templates', {
    category: 'PERIODIC', name: '테스트 정기점검',
    items: [{ title: '항목 A', defaultAssigneeRole: 'VIEWER', dueDays: 5 }],
  }, ownerToken);
  assert.equal(created.status, 201);
  const template = created.json.template as { id: string };
  const disabled = await api('PATCH', `/api/checklists/templates/${template.id}`, { enabled: false }, ownerToken);
  assert.equal(disabled.status, 200);
});

test('P2 - 실행건 생성 시 템플릿 항목이 태스크로 복제되고 담당자·기한이 설정된다', async () => {
  const list = await api('GET', '/api/checklists/templates', undefined, ownerToken);
  const templates = list.json.templates as Array<{ id: string; category: string }>;
  const onboard = templates.find((t) => t.category === 'ONBOARD')!;
  const created = await api('POST', '/api/checklists/instances', {
    templateId: onboard.id, memberId: viewerId,
  }, ownerToken);
  assert.equal(created.status, 201);
  const tasks = created.json.tasks as Array<{ id: string; status: string; assigneeId?: string; dueDate?: string }>;
  assert.equal(tasks.length, 9);
  assert.ok(tasks.every((t) => t.status === '미착수' && t.dueDate));

  // 일반 사용자는 자기 실행건만 조회 가능
  const mine = await api('GET', '/api/checklists/instances', undefined, viewerToken);
  assert.equal((mine.json.instances as unknown[]).length, 1);
  const others = await api('GET', `/api/checklists/instances?memberId=${ownerToken.slice(0, 6)}`, undefined, viewerToken);
  assert.equal((others.json.instances as unknown[]).length, 0, '다른 사람 실행건 필터링');

  // 인스턴스 ID 저장(다음 테스트에서 사용)
  lastInstanceId = (created.json.instance as { id: string }).id;
  lastTaskId = tasks[0].id;
});

let lastInstanceId = '';
let lastTaskId = '';

test('P2 - 완료에는 증적이 필수이고 담당자·관리자만 처리할 수 있다', async () => {
  // 담당자 미지정 태스크는 일반 사용자가 처리 불가
  const forbidden = await api('PATCH', `/api/checklists/tasks/${lastTaskId}`, { status: '진행중' }, viewerToken);
  assert.equal(forbidden.status, 403);

  // 증적 없는 완료 시도 → 422
  const noEvidence = await api('PATCH', `/api/checklists/tasks/${lastTaskId}`, { status: '완료' }, ownerToken);
  assert.equal(noEvidence.status, 422);
  assert.equal(noEvidence.json.code, 'EVIDENCE_REQUIRED');

  // 담당자 배정 + 증적 첨부 후 완료
  const assigned = await api('PATCH', `/api/checklists/tasks/${lastTaskId}`, {
    assigneeId: viewerId, dueDate: '2026-12-31',
  }, ownerToken);
  assert.equal(assigned.status, 200);

  const done = await api('PATCH', `/api/checklists/tasks/${lastTaskId}`, {
    status: '완료', evidenceNote: '계정 발급 확인서 첨부',
  }, viewerToken);
  assert.equal(done.status, 200);
  const task = done.json.task as { status: string; completedBy?: string; evidenceNote?: string };
  assert.equal(task.status, '완료');
  assert.equal(task.completedBy, viewerId, '담당자가 완료 처리');
  assert.ok(task.evidenceNote?.includes('확인서'));

  // 감사 로그에 상태 전이와 증적이 기록됨
  const workspace = await api('GET', '/api/workspace', undefined, ownerToken);
  const logs = workspace.json.auditLogs as Array<{ type: string; detail: string }>;
  assert.ok(logs.some((l) => l.type === '체크리스트항목처리' && l.detail.includes('증적')));
});

test('P2 - 실행건 취소 후에는 항목을 수정할 수 없다', async () => {
  const cancelled = await api('POST', `/api/checklists/instances/${lastInstanceId}/cancel`, {}, ownerToken);
  assert.equal(cancelled.status, 200);
  const blocked = await api('PATCH', `/api/checklists/tasks/${lastTaskId}`, { status: '완료', evidenceNote: 'x' }, ownerToken);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json.code, 'INSTANCE_CLOSED');
});
