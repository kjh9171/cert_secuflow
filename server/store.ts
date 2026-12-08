import { createHash } from 'node:crypto';
import { toPublicMember } from './auth.ts';
import fs from 'node:fs';
import path from 'node:path';
import { calculateAssetRisk, calculateSelfCheckStats } from '../src/shared/risk.ts';
import type {
  Asset,
  AuditLogEntry,
  AuditVerificationResult,
  BusinessPlanState,
  ChecklistInstance,
  ChecklistTask,
  ChecklistTemplate,
  ChecklistTemplateItem,
  ApprovalEvent,
  ApprovalRequest,
  ApprovalStep,
  AssetAssignment,
  EmployeeAccount,
  ComplianceItem,
  Department,
  DesignPartner,
  DocumentType,
  FinancialYearProjection,
  IssuedDocument,
  Member,
  Offboarding,
  OffboardingTemplateItem,
  OpsReport,
  PeriodStatsRecord,
  PricingTierConfig,
  PricingTierId,
  RbacRole,
  ScanRule,
  SelfCheckQuestion,
  ShadowItItem,
  SoAControl,
  TenantConfig,
  Vulnerability,
  WorkspaceSnapshot,
} from '../src/shared/types.ts';

// Vercel 서버리스는 파일시스템이 읽기 전용이므로 /tmp만 쓸 수 있다
// SECUFLOW_DATA_DIR은 테스트 격리와 운영 배포 위치를 위해 명시적 재정의가 가능하다
const DATA_DIR = process.env.SECUFLOW_DATA_DIR
  ? path.resolve(process.env.SECUFLOW_DATA_DIR)
  : process.env.VERCEL
    ? path.resolve('/tmp', 'secuflow-data')
    : path.resolve(process.cwd(), 'data');
const DB_FILE = path.resolve(DATA_DIR, 'secuflow-db.json');

export interface PersistedDatabase {
  tenant: TenantConfig;
  members: Member[];
  departments: Department[];
  checklistTemplates: ChecklistTemplate[];
  checklistTemplateItems: ChecklistTemplateItem[];
  checklistInstances: ChecklistInstance[];
  checklistTasks: ChecklistTask[];
  approvalRequests: ApprovalRequest[];
  approvalSteps: ApprovalStep[];
  approvalEvents: ApprovalEvent[];
  assetAssignments: AssetAssignment[];
  employeeAccounts: EmployeeAccount[];
  assets: Asset[];
  shadowIts: ShadowItItem[];
  scanRules: ScanRule[];
  vulnerabilities: Vulnerability[];
  offboardingTemplates: OffboardingTemplateItem[];
  offboardings: Offboarding[];
  soaControls: SoAControl[];
  selfCheckQuestions: SelfCheckQuestion[];
  opsReports: OpsReport[];
  complianceItems: ComplianceItem[];
  auditLogs: AuditLogEntry[];
  issuedDocuments: IssuedDocument[];
  periodRecords: PeriodStatsRecord[];
  designPartners: DesignPartner[];
  businessPlan: BusinessPlanState;
}

// 감사 체인 헬퍼는 server/audit.ts로 이동했다. 기존 import 경로 호환을 위해 재수출한다.
// 시드 생성기는 server/seed.ts로 이동했다. 기존 import 경로 호환을 위해 재수출한다.
export {
  calibrateBusinessPlanFromPartners,
  createInitialBusinessPlan,
  recalculateBusinessFinancials,
  createInitialChecklistSeeds,
  createInitialDesignPartners,
  createInitialOffboardingTemplates,
  createInitialScanRules,
  createInitialSeedDatabase,
} from './seed.ts';
export { appendAuditRow, computeAuditHash, verifyAuditChain } from './audit.ts';
import { verifyAuditChain } from './audit.ts';
import { createInitialSeedDatabase, createOperationalSeedDatabase, recalculateBusinessFinancials } from './seed.ts';

// 새 워크스페이스/테넌트의 초기 상태: 운영(배포)에서는 데모 콘텐츠 없이 시작한다.
// 로컬 데모 시연은 기본값(데모 시드)을 유지하고, SEED_DEMO_DATA=false로 강제할 수 있다.
function initialSeedForEnvironment(): PersistedDatabase {
  return process.env.NODE_ENV === 'production' || process.env.SEED_DEMO_DATA === 'false'
    ? createOperationalSeedDatabase()
    : createInitialSeedDatabase();
}
function hydrateCurrentHalfPeriod(db: PersistedDatabase): void {
  const current = db.periodRecords.find((p) => p.periodId === '2026-2H');
  if (!current) return;

  const h2Assets = db.assets.filter(
    (a) => a.acquiredAt >= '2026-07-01' && a.acquiredAt <= '2026-12-31'
  );
  const h2Shadow = db.shadowIts.filter(
    (s) => s.detectedAt >= '2026-07-01' && s.detectedAt <= '2026-12-31'
  );
  const h2ShadowResolved = h2Shadow.filter(
    (s) => s.status === '공식편입' || s.status === '차단완료'
  );
  const h2Offs = db.offboardings.filter(
    (o) => o.resignationDate >= '2026-07-01' && o.resignationDate <= '2026-12-31'
  );
  const h2OffDone = h2Offs.filter((o) => o.status === '승인완료');
  const h2Vulns = db.vulnerabilities.filter(
    (v) => v.detectedAt >= '2026-07-01' && v.detectedAt <= '2026-12-31'
  );
  const h2VulnClosed = h2Vulns.filter(
    (v) => v.status === '조치완료' || v.status === '예외승인'
  );

  const riskScores = db.assets.map(
    (a) => calculateAssetRisk(a, db.vulnerabilities, db.tenant).riskScore
  );
  const avgRisk =
    riskScores.length > 0
      ? Number(
          (riskScores.reduce((acc, s) => acc + s, 0) / riskScores.length).toFixed(1)
        )
      : 0;

  const soaDone = db.soaControls.filter((c) => c.status === '이행완료').length;
  const soaPct = Math.round((soaDone / (db.soaControls.length || 1)) * 100);
  const scPct = calculateSelfCheckStats(db.selfCheckQuestions).pct;

  current.totalAssets = db.assets.filter((a) => a.status !== '폐기').length;
  current.newAssets = h2Assets.length;
  current.shadowItDetected = h2Shadow.length;
  current.shadowItResolved = h2ShadowResolved.length;
  current.offboardingTotal = h2Offs.length;
  current.offboardingOnTimePct =
    h2Offs.length > 0 ? Math.round((h2OffDone.length / h2Offs.length) * 100) : 100;
  current.vulnDetected = h2Vulns.length;
  current.vulnClosedPct =
    h2Vulns.length > 0 ? Math.round((h2VulnClosed.length / h2Vulns.length) * 100) : 100;
  current.avgRiskScore = avgRisk;
  current.ismspReadinessPct = Math.round((soaPct + scPct) / 2);
}

export function loadDatabase(): PersistedDatabase {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    const seed = initialSeedForEnvironment();
    saveDatabase(seed);
    return seed;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;
    const seed = initialSeedForEnvironment();

    // Safe migration if loading a DB created before Shadow IT & PeriodStats were added
    const migrated: PersistedDatabase = {
      // 이전 운영 DB(tenant.id 없음)는 시드 테넌트로 정규화해야 P0 세션 바인딩 검증이 동작한다.
      tenant: parsed.tenant ? { ...seed.tenant, ...parsed.tenant, id: parsed.tenant.id ?? seed.tenant.id } : seed.tenant,
      members: parsed.members ?? seed.members,
      assets: parsed.assets ?? seed.assets,
      shadowIts: parsed.shadowIts ?? seed.shadowIts,
      scanRules: parsed.scanRules ?? seed.scanRules,
      vulnerabilities: (parsed.vulnerabilities ?? seed.vulnerabilities).map((v) => ({
        ...v,
        detectedAt: v.detectedAt ?? '2026-11-15',
      })),
      offboardingTemplates: parsed.offboardingTemplates ?? seed.offboardingTemplates,
      offboardings: (parsed.offboardings ?? seed.offboardings).map((o) => ({
        ...o,
        blockedAttempts: o.blockedAttempts ?? 0,
      })),
      departments: parsed.departments ?? seed.departments,
      checklistTemplates: parsed.checklistTemplates ?? seed.checklistTemplates,
      checklistTemplateItems: parsed.checklistTemplateItems ?? seed.checklistTemplateItems,
      checklistInstances: parsed.checklistInstances ?? [],
      checklistTasks: parsed.checklistTasks ?? [],
      approvalRequests: parsed.approvalRequests ?? [],
      approvalSteps: parsed.approvalSteps ?? [],
      approvalEvents: parsed.approvalEvents ?? [],
      assetAssignments: parsed.assetAssignments ?? [],
      employeeAccounts: parsed.employeeAccounts ?? [],
      soaControls: parsed.soaControls ?? seed.soaControls,
      selfCheckQuestions: parsed.selfCheckQuestions ?? seed.selfCheckQuestions,
      opsReports: parsed.opsReports ?? seed.opsReports,
      complianceItems: parsed.complianceItems ?? seed.complianceItems,
      auditLogs: parsed.auditLogs ?? seed.auditLogs,
      issuedDocuments: parsed.issuedDocuments ?? [],
      periodRecords: parsed.periodRecords ?? seed.periodRecords,
      designPartners: parsed.designPartners ?? seed.designPartners,
      businessPlan: parsed.businessPlan
        ? recalculateBusinessFinancials(parsed.businessPlan)
        : seed.businessPlan,
    };

    // P0 (S5, 직무분리 BR-13): 시드 테넌트의 '등록자 본인 승인'은 명시적 관리자 선택이 아닌 한 차단이 기본이다.
    // 기존 운영 데이터에 true가 저장되어 있을 수 있어 로드 시 강제 보정(안전 기본값).
    // 관리자가 /api/tenant으로 명시적으로 허용한 경우(selfApproveExplicitlyEnabled)만 존중한다.
    if (
      migrated.tenant.id === 'secuflow' &&
      migrated.tenant.allowOwnerSelfApprove !== false &&
      !migrated.tenant.selfApproveExplicitlyEnabled
    ) {
      migrated.tenant.allowOwnerSelfApprove = false;
    }

    // P1 (조직·임직원 관리): 이전 운영 데이터(부서 문자열만 있는 멤버)는 부서 엔티티를
    // 자동 유추해 연결한다. 데이터 손실 없이 구조만 업그레이드(레이지 마이그레이션).
    reconcileDepartments(migrated);

    return migrated;
  } catch {
    const seed = initialSeedForEnvironment();
    saveDatabase(seed);
    return seed;
  }
}

// 영속화 계층: 운영은 Neon(버전 잠금), 로컬 개발은 JSON 파일
const DATABASE_URL = process.env.DATABASE_URL ?? '';
let currentVersion = 0;
let dirty = false;
let activeDb: PersistedDatabase | null = null;

export function isDatabaseEnabled(): boolean {
  return Boolean(DATABASE_URL);
}

// 서버리스 핸들러가 요청마다 최신 상태를 반영할 때 쓰는 활성 db 참조
export function getActiveDatabase(): PersistedDatabase | null {
  return activeDb;
}

// 원격 상태는 파일 로드 경로의 정규화를 거치지 않는다. 구 데이터의 tenant에 id 등 필수 필드가
// 없으면 세션 테넌트 바인딩(db.tenant.id)이 undefined가 되어 로그인 후 모든 API가 거부되므로,
// 현재 메모리 테넌트를 기준으로 누락 필드만 보정한다.
export function mergeRemoteTenantState(target: PersistedDatabase, incoming: PersistedDatabase): PersistedDatabase {
  if (!incoming.tenant) return { ...incoming, tenant: target.tenant };
  return {
    ...incoming,
    tenant: {
      ...target.tenant,
      ...incoming.tenant,
      id: incoming.tenant.id ?? target.tenant.id,
    },
  };
}

// 서버 기동 시 원격 상태를 읽어 메모리 db에 반영하고 버전을 기억한다
export async function initializePersistence(db: PersistedDatabase): Promise<void> {
  activeDb = db;
  if (isDatabaseEnabled()) {
    // DATABASE_URL이 없을 때 모듈 로드에서 예외가 나지 않도록 동적 import 사용
    const { initializeState } = await import('./state-sync.ts');
    const state = await initializeState(db);
    Object.assign(db, mergeRemoteTenantState(db, state.db));
    currentVersion = state.version;
  }
}

// 요청마다 최신 상태를 다시 읽어 낡은 메모리 상태로 쓰는 문제를 막는다
export async function reloadState(db: PersistedDatabase): Promise<void> {
  if (!isDatabaseEnabled()) return;
  const { loadLatest } = await import('./state-sync.ts');
  const latest = await loadLatest();
  if (!latest) return;
  Object.assign(db, mergeRemoteTenantState(db, latest.db));
  currentVersion = latest.version;
  dirty = false;
}

// 응답 직전에 호출: 버전이 같을 때만 커밋하고, 실패하면 예외를 던져 성공으로 위장하지 않는다
export async function flushDatabaseSync(): Promise<void> {
  if (!dirty || !isDatabaseEnabled() || !activeDb) {
    dirty = false;
    return;
  }
  const { saveIfUnchanged, StateConflictError } = await import('./state-sync.ts');
  const ok = await saveIfUnchanged(activeDb, currentVersion);
  if (!ok) throw new StateConflictError();
  currentVersion += 1;
  dirty = false;
}

export function saveDatabase(db: PersistedDatabase): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  // (S4) 비시드 테넌트는 전용 파일에 저장해 단일 DB_FILE이 서로의 데이터를 덮어쓰는 것을 방지한다.
  // 시드(기본 운영) 테넌트는 기존 DB_FILE 경로를 그대로 유지해 데이터 보존을 보장한다.
  const targetFile = isRegisteredNonSeedTenant(db) ? tenantDbFile(db.tenant.id) : DB_FILE;
  const tmpFile = path.resolve(DATA_DIR, `secuflow-db.${process.pid}.tmp.json`);
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, targetFile);

  // 원격 쓰기는 표시만 해 두고 응답 직전 flush에서 커밋(동기 호출부 수정 불필요)
  if (isDatabaseEnabled()) {
    activeDb = db;
    dirty = true;
  }
}

// ── 멀티테넌트: 고객별 상태 맵 + 영속 레지스트리 ────────────────────────
const tenantStates = new Map<string, PersistedDatabase>();
let activeTenantId = 'secuflow';

const TENANT_REGISTRY_FILE = path.resolve(DATA_DIR, 'secuflow-tenants.json');

export function tenantDbFile(id: string): string {
  return path.resolve(DATA_DIR, `secuflow-db.${id}.json`);
}

export function isRegisteredNonSeedTenant(db: PersistedDatabase): boolean {
  return Boolean(db.tenant?.id && db.tenant.id !== 'secuflow' && tenantStates.has(db.tenant.id));
}

export function getActiveTenantId(): string {
  return activeTenantId;
}

export function getTenantState(id: string): PersistedDatabase | null {
  return tenantStates.get(id) ?? null;
}

export function getAllTenantStates(): Record<string, PersistedDatabase> {
  const result: Record<string, PersistedDatabase> = {};
  for (const [id, state] of tenantStates) {
    result[id] = state;
  }
  return result;
}

// 등록된(비시드) 테넌트 하나를 전용 파일 + 레지스트리에 쓴다. 기존 데이터는 보존된다.
export function persistTenantState(state: PersistedDatabase): void {
  if (state.tenant.id === 'secuflow') return; // 시드는 saveDatabase로 관리
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = path.resolve(DATA_DIR, `secuflow-db.${state.tenant.id}.${process.pid}.tmp.json`);
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpFile, tenantDbFile(state.tenant.id));

  const registry = loadTenantRegistry();
  if (!registry.some((r) => r.id === state.tenant.id)) {
    registry.push({ id: state.tenant.id, name: state.tenant.name });
  } else {
    const entry = registry.find((r) => r.id === state.tenant.id)!;
    entry.name = state.tenant.name;
  }
  fs.writeFileSync(TENANT_REGISTRY_FILE, JSON.stringify(registry, null, 2), 'utf8');
}

export function loadTenantRegistry(): Array<{ id: string; name: string }> {
  if (!fs.existsSync(TENANT_REGISTRY_FILE)) return [];
  try {
    const raw = fs.readFileSync(TENANT_REGISTRY_FILE, 'utf8');
    return JSON.parse(raw) as Array<{ id: string; name: string }>;
  } catch {
    return [];
  }
}

// 서버 기동 시 레지스트리에 등록된 테넌트 상태를 전용 파일에서 다시 불러온다(재기동 소실 방지).
export function hydrateTenantStates(): void {
  for (const entry of loadTenantRegistry()) {
    const file = tenantDbFile(entry.id);
    if (!fs.existsSync(file)) continue;
    try {
      const state = JSON.parse(fs.readFileSync(file, 'utf8')) as PersistedDatabase;
      // P1: 이전 형식(부서 없음) 고객 데이터는 부서 엔티티로 자동 보정해 재기동에도 보존
      reconcileDepartments(state);
      tenantStates.set(entry.id, state);
    } catch {
      // 파일 손상 시 건너뛰기(로그는 운영자 확인용)
    }
  }
}

export function registerTenantState(id: string, state: PersistedDatabase, activate = false): void {
  tenantStates.set(id, state);
  persistTenantState(state); // (S4) 등록 즉시 영속화해 재기동 시에도 유지된다
  if (activate) {
    activeTenantId = id;
  }
}

export function activateTenant(id: string): PersistedDatabase | null {
  const state = tenantStates.get(id);
  if (!state) return null;
  activeTenantId = id;
  persistTenantState(state); // 활성화 상태도 영속화
  return state;
}

export function deleteTenantState(id: string): PersistedDatabase | null {
  const state = tenantStates.get(id);
  if (!state) return null;
  tenantStates.delete(id);

  // 레지스트리에서 제거하고 전용 파일도 정리한다. 시드 데이터(DB_FILE)에는 손대지 않는다.
  const registry = loadTenantRegistry().filter((r) => r.id !== id);
  fs.writeFileSync(TENANT_REGISTRY_FILE, JSON.stringify(registry, null, 2), 'utf8');
  try {
    if (fs.existsSync(tenantDbFile(id))) fs.unlinkSync(tenantDbFile(id));
  } catch {
    // 파일 삭제 실패는 무시(데이터 보존 우선)
  }
  return state;
}

// P0 (S7) 역할 기반 데이터 범위(ABAC): 운영자 전용 파트너·재무 시뮬레이터는
// 비-OWNER에게는 노출하지 않는다. role 전달 없이 호출하면(기존 동작) 전체를 반환한다.
function redactedBusinessPlan(plan: PersistedDatabase['businessPlan']): PersistedDatabase['businessPlan'] {
  return {
    pricingTiers: plan.pricingTiers,
    financialYears: (plan.financialYears ?? []).map((y) => ({
      ...y,
      customers: { starter: 0, growth: 0, business: 0, enterprise: 0 },
      annualCostManwon: 0,
      baselineMrrManwon: 0,
      baselineArrManwon: 0,
      calibratedMrrManwon: 0,
      calibratedArrManwon: 0,
      calibratedNetProfitManwon: 0,
    })),
    monthlyChurnPct: plan.monthlyChurnPct,
    targetPilotConversionPct: plan.targetPilotConversionPct,
    lastCalibratedAt: '',
    calibrationSourceNote: '비권한 범위 — 집계값만 노출',
  };
}

// P1 (조직·임직원 관리): 부서 엔티티와 멤버의 dept 문자열 정합성 보장.
// - 등록된 부서에 없는 부서명이 있는 멤버가 있으면 부서 엔티티를 자동 생성(DEPT-<n>)
// - departmentId가 없는 멤버는 이름 일치로 기존 부서에 연결(이전 운영 데이터 보존)
export function reconcileDepartments(db: PersistedDatabase): void {
  if (!Array.isArray(db.departments)) db.departments = [];
  for (const member of db.members) {
    const deptName = member.dept.trim();
    if (!deptName) continue;
    let dept = db.departments.find((d) => d.name.toLowerCase() === deptName.toLowerCase());
    if (!dept) {
      const nextNum = String(nextDepartmentSeq(db.departments)).padStart(2, '0');
      dept = { id: `DEPT-${nextNum}`, name: member.dept };
      db.departments.push(dept);
    }
    if (member.departmentId !== dept.id) {
      member.departmentId = dept.id;
    }
  }
}

// 부서 ID 연속번호: 기존 최대 번호 + 1(삭제 후 재사용 방지)
function nextDepartmentSeq(departments: Department[]): number {
  return departments.reduce((max, d) => {
    const n = Number.parseInt(d.id.replace(/\D/g, ''), 10);
    return Number.isFinite(n) && n > max ? n : max;
  }, 0) + 1;
}

// P1: 부서명을 기준으로 엔티티를 조회하거나 생성(대소문자 무시)해 반환한다.
export function ensureDepartment(db: PersistedDatabase, name: string): Department {
  if (!Array.isArray(db.departments)) db.departments = [];
  const trimmed = name.trim();
  let dept = db.departments.find((d) => d.name.toLowerCase() === trimmed.toLowerCase());
  if (!dept) {
    const nextNum = String(nextDepartmentSeq(db.departments)).padStart(2, '0');
    dept = { id: `DEPT-${nextNum}`, name: trimmed };
    db.departments.push(dept);
  }
  return dept;
}

export function buildWorkspaceSnapshot(db: PersistedDatabase, role?: RbacRole): WorkspaceSnapshot {
  hydrateCurrentHalfPeriod(db);
  const auditVerification = verifyAuditChain(db.auditLogs);
  // P0 (S7): 미인증·역할 누락 요청은 OWNER 전용 데이터를 못 보는 '닫혀 있는 쪽으로 실패'가 기본이다.
  const operatorOnlyVisible = role !== 'OWNER';
  return {
    tenant: db.tenant,
    // 비밀번호 해시는 어떤 응답에도 포함하지 않음(T-09)
    members: db.members.map(toPublicMember),
    // P1 (조직·임직원 관리): 조직도 데이터. 부서명은 민감정보가 아니므로 전 역할 노출
    departments: db.departments,
    // P2 (보안 체크리스트): 템플릿·실행건·태스크를 프런트엔드에 제공
    checklistTemplates: db.checklistTemplates,
    checklistTemplateItems: db.checklistTemplateItems,
    checklistInstances: db.checklistInstances,
    checklistTasks: db.checklistTasks,
    approvalRequests: db.approvalRequests,
    approvalSteps: db.approvalSteps,
    approvalEvents: db.approvalEvents,
    assetAssignments: db.assetAssignments,
    employeeAccounts: db.employeeAccounts,
    assets: db.assets,
    shadowIts: db.shadowIts,
    scanRules: db.scanRules,
    vulnerabilities: db.vulnerabilities,
    offboardingTemplates: db.offboardingTemplates,
    offboardings: db.offboardings,
    soaControls: db.soaControls,
    selfCheckQuestions: db.selfCheckQuestions,
    opsReports: [...db.opsReports].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    ),
    complianceItems: db.complianceItems,
    auditLogs: [...db.auditLogs].sort((a, b) => b.seq - a.seq),
    issuedDocuments: [...db.issuedDocuments].sort((a, b) =>
      b.issuedAt.localeCompare(a.issuedAt)
    ),
    periodRecords: db.periodRecords,
    designPartners: operatorOnlyVisible ? [] : db.designPartners,
    businessPlan: operatorOnlyVisible
      ? redactedBusinessPlan(db.businessPlan)
      : recalculateBusinessFinancials(db.businessPlan),
    auditVerification,
  };
}

export function createDocumentSnapshot(
  db: PersistedDatabase,
  docType: DocumentType,
  issuer: Member,
  executiveBrief?: string
): IssuedDocument {
  const now = new Date().toISOString();
  const dateCompact = now.slice(0, 10).replace(/-/g, '');
  const seqNum = String(db.issuedDocuments.length + 1).padStart(3, '0');
  const codeMap: Record<DocumentType, { code: string; title: string }> = {
    ASSET: { code: 'AST', title: '2026년도 정보자산 관리대장' },
    OFFBOARDING: { code: 'OFF', title: '퇴직자 보안점검 및 정보자산 회수 확인서' },
    RISK: { code: 'RSK', title: '2026년도 정보보호 위험분석 및 처리계획서' },
    SOA: { code: 'SOA', title: 'ISMS-P 정보보호 관리체계 운영명세서 (SoA)' },
    EXEC_REPORT: {
      code: 'OPS',
      title: '통합 보안운영 현황 · 법규 컴플라이언스 보고서',
    },
  };
  const meta = codeMap[docType];
  const docNo = `${db.tenant.docPrefix}-${dateCompact}-${meta.code}-${seqNum}`;

  const snapshot: IssuedDocument['snapshot'] = {
    tenantName: db.tenant.name,
    doaThreshold: db.tenant.doaThreshold,
  };

  if (docType === 'ASSET') {
    snapshot.assets = structuredClone(db.assets);
  } else if (docType === 'OFFBOARDING') {
    snapshot.offboardings = db.offboardings.map((off) => {
      const m = db.members.find((mem) => mem.id === off.memberId);
      return {
        ...structuredClone(off),
        memberName: m?.name ?? '알 수 없음',
        memberDept: m?.dept ?? '-',
        memberRole: m?.roleTitle ?? '-',
      };
    });
  } else if (docType === 'RISK') {
    snapshot.risks = db.assets.map((asset) => {
      const r = calculateAssetRisk(asset, db.vulnerabilities, db.tenant);
      return {
        asset: structuredClone(asset),
        assetValue: r.assetValue,
        threat: r.threat,
        vulnScore: r.vulnScore,
        riskScore: r.riskScore,
        isUnacceptable: r.isUnacceptable,
      };
    });
  } else if (docType === 'SOA') {
    snapshot.soaControls = structuredClone(db.soaControls);
  } else {
    snapshot.opsReports = structuredClone(db.opsReports);
    snapshot.complianceItems = structuredClone(db.complianceItems);
    if (executiveBrief && executiveBrief.trim()) {
      snapshot.executiveBrief = executiveBrief.trim();
    }
  }

  const sha256 = createHash('sha256')
    .update(JSON.stringify({ docNo, docType, issuedAt: now, snapshot }), 'utf8')
    .digest('hex');

  const issued: IssuedDocument = {
    id: `DOC-${Date.now()}`,
    docNo,
    docType,
    title: meta.title,
    issuedAt: now,
    issuedBy: `${issuer.name} (${issuer.dept})`,
    sha256,
    // 서명 워크플로: 발행 직후는 초안이며 기안자 서명·상신 후 승인자 서명으로 완료된다.
    createdById: issuer.id,
    approvalStatus: 'DRAFT',
    snapshot,
  };
  db.issuedDocuments.push(issued);
  return issued;
}

export function canPerform(
  role: RbacRole,
  action:
    | 'MEMBER_WRITE'
    | 'ASSET_WRITE_ANY'
    | 'ASSET_WRITE_OWN'
    | 'SHADOW_IT_WRITE'
    | 'OFFBOARDING_CREATE'
    | 'OFFBOARDING_TASK_ANY'
    | 'OFFBOARDING_TASK_OWN'
    | 'OFFBOARDING_APPROVE'
    | 'VULN_WRITE_ANY'
    | 'VULN_WRITE_OWN'
    | 'RISK_CONFIG_WRITE'
    | 'SOA_WRITE'
    | 'DOCUMENT_ISSUE'
    | 'PERIOD_STATS_WRITE'
    | 'CHECKLIST_ADMIN_WRITE'
    | 'OPS_WRITE'
    | 'OPS_APPROVE'
    | 'COMPLIANCE_WRITE'
    | 'PARTNER_WRITE'
    | 'BUSINESS_WRITE'
    | 'AI_USE'
    | 'TENANT_WRITE',
  isOwnerOfResource = false
): boolean {
  if (role === 'OWNER') return true;
  if (role === 'AUDITOR') return action === 'AI_USE';
  if (role === 'VIEWER') return action === 'AI_USE';

  if (role === 'SECURITY_ADMIN') {
    return action !== 'MEMBER_WRITE' && action !== 'TENANT_WRITE';
  }

  if (role === 'ASSET_OWNER') {
    if (action === 'OPS_WRITE' || action === 'AI_USE') return true;
    if (!isOwnerOfResource) return false;
    return (
      action === 'ASSET_WRITE_OWN' ||
      action === 'OFFBOARDING_TASK_OWN' ||
      action === 'VULN_WRITE_OWN'
    );
  }

  return false;
}
