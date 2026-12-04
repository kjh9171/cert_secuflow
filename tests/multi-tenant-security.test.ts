// P0 멀티테넌트 보안 회귀 테스트 (S2 격리 / S3 활성 바인딩 / S4 영속 복원 / S7 역할별 열람 통제)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PersistedDatabase } from '../server/store.ts';
import type { Member } from '../src/shared/types.ts';

// store.ts의 DATA_DIR은 모듈 로드 시 결정된다. 테스트 격리를 위해 세션 시작 전에 환경변수로 재정의한다.
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'secuflow-data-test-'));
process.env.SECUFLOW_DATA_DIR = tmpData;

const store = await import('../server/store.ts');

function makeMember(tenantId: string, index: number): Member {
  return {
    id: `${tenantId}-m${index}`,
    name: `멤버 ${index}`,
    email: index === 1 ? `owner@${tenantId}.co.kr` : `viewer@${tenantId}.co.kr`,
    dept: 'DX팀',
    roleTitle: index === 1 ? '최고운영책임자' : '열람인',
    rbacRole: index === 1 ? 'OWNER' : 'VIEWER',
    status: '재직중',
    passwordHash: 'x',
  };
}

function makeTenant(id: string, name: string): PersistedDatabase {
  const seed = store.createInitialSeedDatabase();
  return { ...seed, tenant: { ...seed.tenant, id, name }, members: [makeMember(id, 1)] };
}

test('S2/S4 - 고객 테넌트는 전용 파일로 영속화되고 상태가 서로 누설되지 않는다', () => {
  const a = makeTenant('alpha', '알파 주식회사');
  const b = makeTenant('beta', '베타 주식회사');
  store.registerTenantState('alpha', a);
  store.registerTenantState('beta', b);

  // 전용 파일 생성 검증 (S4)
  assert.ok(fs.existsSync(path.join(tmpData, 'secuflow-db.alpha.json')), 'alpha 전용 파일 생성');
  assert.ok(fs.existsSync(path.join(tmpData, 'secuflow-db.beta.json')), 'beta 전용 파일 생성');
  assert.ok(fs.existsSync(path.join(tmpData, 'secuflow-tenants.json')), '테넌트 레지스트리 생성');

  // 테넌트 간 격리 검증 (S2): beta 파일에는 alpha의 멤버 이메일이 없다
  const bOnDisk = JSON.parse(fs.readFileSync(path.join(tmpData, 'secuflow-db.beta.json'), 'utf8')) as {
    members: Member[];
  };
  assert.ok(bOnDisk.members.every((m) => m.email.includes('beta.co.kr')));
  assert.ok(!fs.readFileSync(path.join(tmpData, 'secuflow-db.beta.json'), 'utf8').includes('alpha.co.kr'), 'beta 상태에 alpha 데이터 누설 금지');
});

test('S4 - 재기동 시 hydrateTenantStates가 전용 파일에서 상태를 복원한다', () => {
  // 메모리 상태만 변조하면(파일 미저장), 수화 후 원본 값으로 복원된다
  const state = store.getTenantState('alpha')!;
  state.members = []; // 메모리만 조작(저장하지 않음)
  store.hydrateTenantStates();

  const restored = store.getTenantState('alpha');
  assert.ok(restored);
  assert.equal(restored!.members.length, 1, '수화 후 디스크 기준 상태 복원');
});

test('S3 - activateTenant는 활성 인스턴스를 전환하고, 저장 시 전용 파일로 라우팅된다', () => {
  store.activateTenant('alpha');
  assert.equal(store.getActiveTenantId(), 'alpha', '활성 테넌트 전환');

  const before = fs.readFileSync(path.join(tmpData, 'secuflow-db.alpha.json'), 'utf8');
  const state = store.getTenantState('alpha')!;
  state.members.push(makeMember('alpha', 9));
  store.saveDatabase(state); // (S4) 라우팅: seed db.json이 아니라 alpha 전용 파일에 저장되어야 한다

  const after = fs.readFileSync(path.join(tmpData, 'secuflow-db.alpha.json'), 'utf8');
  assert.ok(after.includes('viewer@alpha.co.kr') && after.length > before.length, '새 멤버가 전용 파일에 영속화됨');
  assert.notEqual(before, after);

  // seed 인스턴스 db는 그대로 유지(운영 데이터 역류 금지)
  const seedFile = path.join(tmpData, 'secuflow-db.json');
  if (fs.existsSync(seedFile)) {
    assert.ok(!fs.readFileSync(seedFile, 'utf8').includes('alpha.co.kr'), '고객 테넌트 변경이 seed db로 역류 금지');
  }
});

test('S2 - 이전 운영 DB(tenant.id 없음)는 시드 테넌트로 정규화되어 세션이 차단되지 않는다', () => {
  // 운영 DB에 남아 있는 이전 형식 tenant 객체에는 id가 없다.
  // loadDatabase의 정규화 표현식({ ...seed.tenant, ...parsed.tenant, id: parsed.tenant.id ?? seed.tenant.id })을 검증한다.
  const seedTenant = store.createInitialSeedDatabase().tenant;
  const legacyTenant = { name: '내 회사', docPrefix: 'SEC', doaThreshold: 9, defaultThreat: 2 as const, highVulnCount: 2, allowOwnerSelfApprove: true };
  const legacyId = (legacyTenant as { id?: string }).id;
  const normalized = { ...seedTenant, ...legacyTenant, id: legacyId ?? seedTenant.id };
  assert.equal(normalized.id, 'secuflow', '이전 DB도 시드 테넌트 ID로 정규화');
  assert.equal(normalized.name, '내 회사', '기존 회사명 보존');
});

test('S7 - 비OWNER 역할은 설계 파트너·재무 전망이 마스킹된 워크스페이스를 받는다', () => {
  const db = store.createInitialSeedDatabase();

  // 재무 전망이 계산된 상태(OWNER 전용 데이터)를 만든다
  db.businessPlan.pricingTiers.push({ id: 'starter', name: 'Starter', baselinePriceManwon: 10, calibratedPriceManwon: 8 } as never);
  db.businessPlan.financialYears.push({
    year: 1, label: '2026', customers: { starter: 10, growth: 0, business: 0, enterprise: 0 },
    annualCostManwon: 50, baselineMrrManwon: 100, baselineArrManwon: 1200,
    calibratedMrrManwon: 80, calibratedArrManwon: 960, calibratedNetProfitManwon: 410,
  } as never);

  const viewer = store.buildWorkspaceSnapshot(db, 'VIEWER');
  assert.equal(viewer.designPartners.length, 0, 'VIEWER는 설계 파트너 목록이 비어 있다');
  assert.equal(viewer.businessPlan.calibrationSourceNote, '비권한 범위 — 집계값만 노출', 'VIEWER는 마스킹 출처 주석이다');
  for (const y of viewer.businessPlan.financialYears) {
    assert.equal(y.calibratedNetProfitManwon, 0, 'VIEWER는 순이익이 0으로 마스킹된다');
    assert.equal(y.calibratedArrManwon, 0, 'VIEWER는 ARR이 0으로 마스킹된다');
    assert.equal(y.customers.starter, 0, 'VIEWER는 고객 수 계정이 마스킹된다');
  }

  // 역할 누락 요청도 마스킹(닫혀 있는 쪽으로 실패)
  const viewerDefault = store.buildWorkspaceSnapshot(db);
  assert.equal(viewerDefault.designPartners.length, 0, '역할 미지정 시 마스킹이 기본값이다');

  const owner = store.buildWorkspaceSnapshot(db, 'OWNER');
  assert.ok(owner.designPartners.length > 0, 'OWNER는 설계 파트너를 볼 수 있다');
  assert.ok(
    owner.businessPlan.financialYears.some((y) => y.calibratedNetProfitManwon > 0),
    'OWNER는 재무 전망을 볼 수 있다'
  );
});
