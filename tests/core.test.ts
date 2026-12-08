// 핵심 보안 통제 회귀 테스트: 출시 게이트의 최소 자동 검증
import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateAssetRisk, calculateSelfCheckStats } from '../src/shared/risk.ts';
import { appendAuditRow, canPerform, computeAuditHash, mergeRemoteTenantState, verifyAuditChain } from '../server/store.ts';
import { hashPassword, verifyPassword } from '../server/auth.ts';import { loadSessionSecret } from '../server/session-secret.ts';
import type { PersistedDatabase } from '../server/store.ts';
import type { AuditLogEntry, SelfCheckQuestion } from '../src/shared/types.ts';

const cfg = { doaThreshold: 9, defaultThreat: 2 as const, highVulnCount: 2 };

// 구 원격 상태(tenant.id 없음)를 그대로 병합하면 세션 테넌트 바인딩이 깨져 로그인 후 API가 거부된다.
test('원격 상태 병합 시 누락된 tenant.id는 현재 테넌트로 보정된다', () => {
  const target = { tenant: { id: 'secuflow', name: '내 회사', docPrefix: 'SEC' } } as unknown as PersistedDatabase;
  const incoming = { tenant: { name: '고객사', docPrefix: 'CUS' }, members: [] } as unknown as PersistedDatabase;
  const merged = mergeRemoteTenantState(target, incoming);
  assert.equal(merged.tenant.id, 'secuflow'); // 누락 id 보정
  assert.equal(merged.tenant.name, '고객사'); // 원격 값은 유지
  assert.equal(merged.tenant.docPrefix, 'CUS');

  const explicit = { tenant: { id: 'customer-a' } } as unknown as PersistedDatabase;
  assert.equal(mergeRemoteTenantState(target, explicit).tenant.id, 'customer-a'); // 명시 id 우선
});

// T-05 성격: 위험 산식이 명세 BR-04~BR-07을 지키는지 검증
test('위험도 = CIA × 위협 × 취약성, DoA 초과 판정', () => {
  const r = calculateAssetRisk(
    { id: 'A', cia: '상', threat: 2, status: '운용중' },
    [{ assetId: 'A', severity: '상', status: '미조치' }],
    cfg
  );
  assert.equal(r.riskScore, 18);
  assert.equal(r.isUnacceptable, true);
});

test('반납대기 자산은 취약점이 없어도 취약성 2점', () => {
  const r = calculateAssetRisk({ id: 'A', cia: '상', threat: 2, status: '반납대기' }, [], cfg);
  assert.equal(r.vulnScore, 2);
  assert.equal(r.riskScore, 12);
});

test('조치완료 취약점은 위험 산출에서 제외', () => {
  const r = calculateAssetRisk(
    { id: 'A', cia: '상', threat: 2, status: '운용중' },
    [{ assetId: 'A', severity: '상', status: '조치완료' }],
    cfg
  );
  assert.equal(r.riskScore, 6);
});

test('자가진단 점수 YES=2 PARTIAL=1 NO=0', () => {
  const qs = [
    { answer: 'YES' }, { answer: 'PARTIAL' }, { answer: 'NO' },
  ] as SelfCheckQuestion[];
  assert.equal(calculateSelfCheckStats(qs).pct, 50);
});

// T-08: 해시 체인 무결성과 변조 탐지
function makeChain(): AuditLogEntry[] {
  const db = { auditLogs: [] } as unknown as PersistedDatabase;
  for (let i = 0; i < 3; i += 1) {
    appendAuditRow(db, 'MEM-01', '테스트', '이벤트', `내용 ${i}`);
  }
  return db.auditLogs;
}

test('감사 해시 체인이 정상적으로 검증된다', () => {
  assert.equal(verifyAuditChain(makeChain()).ok, true);
});

test('감사 로그 내용 변조 시 불일치 지점을 반환한다', () => {
  const rows = makeChain().map((r) => ({ ...r }));
  rows[1].detail = '변조됨';
  const res = verifyAuditChain(rows);
  assert.equal(res.ok, false);
  assert.equal(res.brokenAt, 2);
});

test('seq 공백·중복도 변조로 탐지한다', () => {
  const rows = makeChain().map((r) => ({ ...r }));
  rows[2].seq = 5;
  assert.equal(verifyAuditChain(rows).ok, false);
});

test('동일 입력의 SHA-256 해시는 항상 같다', () => {
  const unsigned = { seq: 1, ts: '2026-01-01T00:00:00.000Z', actorId: 'MEM-01', actorName: '테스트', type: 'T', detail: 'D', prevHash: '0'.repeat(64) };
  assert.equal(computeAuditHash(unsigned), computeAuditHash(unsigned));
});

// T-06: RBAC가 서버에서 강제되는지 검증
test('VIEWER는 자산 쓰기 권한이 없다', () => {
  assert.equal(canPerform('VIEWER', 'ASSET_WRITE_ANY'), false);
  assert.equal(canPerform('OWNER', 'ASSET_WRITE_ANY'), true);
});

test('AUDITOR는 읽기와 AI 사용만 허용되고 자산 쓰기는 차단된다', () => {
  assert.equal(canPerform('AUDITOR', 'AI_USE'), true);
  assert.equal(canPerform('AUDITOR', 'ASSET_WRITE_ANY'), false);
});

// 비밀번호 해시가 평문이 아니고 검증이 동작하는지(실제 계정 비밀번호 기준)
test('bcrypt 비밀번호 해시 검증', () => {
  const testPassword = 'RealFlow!2026test';
  const hash = hashPassword(testPassword);
  assert.match(hash, /^\$2[aby]\$/); // bcrypt (salt 내장)
  assert.ok(!hash.includes(testPassword));
  assert.equal(verifyPassword(testPassword, hash), true);
  assert.equal(verifyPassword('wrong', hash), false);
  assert.equal(verifyPassword(testPassword, undefined), false);
});

test('레거시 scrypt 해시는 전환 기간에 계속 검증된다', async () => {
  const { randomBytes, scryptSync } = await import('node:crypto');
  const password = 'LegacyFlow!2025test';
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  const legacy = `scrypt$${salt}$${derived}`;
  assert.equal(verifyPassword(password, legacy), true);
  assert.equal(verifyPassword('wrong', legacy), false);
});

test('메일 발송이 미설정이면 재설정 메일은 조용히 실패하고 폴백한다', async () => {
  const { isMailerConfigured, sendPasswordResetEmail } = await import('../server/mailer.ts');
  const originalKey = process.env.RESEND_API_KEY;
  const originalFrom = process.env.MAIL_FROM;
  try {
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
    assert.equal(isMailerConfigured(), false);
    assert.equal(await sendPasswordResetEmail('user@example.com', 'code'), false);
  } finally {
    if (originalKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalKey;
    if (originalFrom === undefined) delete process.env.MAIL_FROM;
    else process.env.MAIL_FROM = originalFrom;
  }
});

test('세션 서명 키는 짧거나 공개된 데모 값을 거부한다', () => {
  const original = process.env.SESSION_SECRET;
  try {
    process.env.SESSION_SECRET = 'short';
    assert.throws(() => loadSessionSecret(), /32자/);
    process.env.SESSION_SECRET = 'change-me-to-a-long-random-string';
    assert.throws(() => loadSessionSecret(), /데모/);
    process.env.SESSION_SECRET = 'a'.repeat(48);
    assert.equal(loadSessionSecret().length, 48);
  } finally {
    if (original === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = original;
  }
});


// server.ts는 도메인별 라우터로 분리되어 가는 중이므로, 소스 가드 테스트는
// server.ts + server/routes/*.ts 전체를 합쳐 검사한다(가드가 이동해도 유지된다).
async function readServerSource(): Promise<string> {
  const fs = await import('node:fs/promises');
  const routesDir = new URL('../server/routes/', import.meta.url);
  const routeFiles = await fs.readdir(routesDir).catch(() => [] as string[]);
  const parts = [await fs.readFile(new URL('../server.ts', import.meta.url), 'utf8')];
  for (const file of routeFiles) {
    if (file.endsWith('.ts')) parts.push(await fs.readFile(new URL(file, routesDir), 'utf8'));
  }
  return parts.join('\n');
}

test('공개 회원가입은 요청한 특권 역할과 무관하게 열람자 권한으로 제한된다', async () => {
  // 공개 가입은 기본 VIEWER이며, 멤버가 0명이고 일회성 부트스트랩 코드가 맞을 때만 OWNER를 허용한다.
  const source = await readServerSource();
  // 가입 경로는 요청 역할을 무시한다: 빈 워크스페이스의 첫 계정만 OWNER, 이후는 VIEWER.
  assert.match(source, /const finalRole: RbacRole = isFirstMember \? 'OWNER' : 'VIEWER'/);
  assert.match(source, /const isFirstMember = db\.members\.length === 0/);
  assert.doesNotMatch(source, /!db\.members\.some\(\(m\) => m\.passwordHash\)/);
});

test('퇴직완료 계정은 비밀번호가 맞아도 로그인과 기존 세션 사용이 차단된다', async () => {
  const source = await readServerSource();
  assert.match(source, /member\.status === '퇴직완료'/);
  assert.match(source, /code: 'SESSION_REVOKED'/);
});

test('관리자 임직원 생성 응답은 공개 멤버 객체를 사용한다', async () => {
  const source = await readServerSource();
  // P0 (S7): 스냅샷 호출은 인증된 직원의 역할을 전달해야 한다(역할 누락 시 마스킹 미적용)
  assert.match(source, /res\.status\(201\)\.json\(\{ member: toPublicMember\(newMember\), workspace: buildWorkspaceSnapshot\(db, actor\.rbacRole\) \}\)/);
});
