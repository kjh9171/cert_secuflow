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

export function createInitialScanRules(): ScanRule[] {
  return [
    {
      id: 'RULE-01',
      codePrefix: 'SRV-07',
      domain: '서버/OS',
      categories: ['하드웨어'],
      title: '불필요한 RPC / Finger / Anonymous FTP 서비스 포트 활성화 점검',
      guide: 'KISA 주요정보통신기반시설 U-19~U-24 · 미사용 네트워크 데몬 비활성화 및 방화벽 차단',
      severity: '중',
      scriptLanguage: 'Bash',
      scriptBody:
        'ss -tulnp | grep -E ":(21|79|111)\\b" && echo "[VULN] Legacy port active" || echo "[PASS] Closed"',
      enabled: true,
      updatedAt: '2026-11-01',
    },
    {
      id: 'RULE-02',
      codePrefix: 'SRV-12',
      domain: '서버/OS',
      categories: ['하드웨어'],
      title: 'OS 보안 패치 및 커널 취약점(CVE) 최신 적용 주기 초과',
      guide: 'KISA 주요정보통신기반시설 U-42 · 분기별 최신 보안 패치 검증 및 적용 권고',
      severity: '상',
      scriptLanguage: 'Bash',
      scriptBody:
        'apt-get -s upgrade | grep -i security || yum check-update --security --quiet',
      enabled: true,
      updatedAt: '2026-11-01',
    },
    {
      id: 'RULE-03',
      codePrefix: 'CLD-09',
      domain: '클라우드/SaaS',
      categories: ['클라우드/SaaS'],
      title: '클라우드 감사 로그(CloudTrail / Workspace Audit) 90일 이상 장기 보관 미설정',
      guide: 'KISA 클라우드 보안 가이드 · 로그 무결성 검증 활성화 및 최소 1년 보존 권고',
      severity: '중',
      scriptLanguage: 'CLI / API',
      scriptBody:
        'aws cloudtrail describe-trails --query "trailList[*].{Name:Name,MultiRegion:IsMultiRegionTrail,LogValidation:LogFileValidationEnabled}"',
      enabled: true,
      updatedAt: '2026-11-05',
    },
    {
      id: 'RULE-04',
      codePrefix: 'CLD-11',
      domain: '클라우드/SaaS',
      categories: ['클라우드/SaaS'],
      title: '장기 미사용(90일 이상) 서비스 계정 및 OAuth 토큰 잔존',
      guide: 'ISMS-P 2.5.1 · 휴면 계정 자동 잠금 및 서드파티 앱 권한 회수',
      severity: '상',
      scriptLanguage: 'Python',
      scriptBody:
        'import boto3, datetime\niam = boto3.client("iam")\n# Check AccessKeyLastUsed > 90 days across active IAM users',
      enabled: true,
      updatedAt: '2026-11-12',
    },
    {
      id: 'RULE-05',
      codePrefix: 'NET-08',
      domain: '네트워크/방화벽',
      categories: ['네트워크/보안'],
      title: '네트워크 장비 SNMP Community String 기본값(public/private) 사용 점검',
      guide: 'KISA 네트워크 장비 취약점 N-06 · SNMPv3 암호화 통신 전환 및 ACL 제한',
      severity: '상',
      scriptLanguage: 'CLI / API',
      scriptBody:
        'show system snmp community | grep -iE "(public|private)"',
      enabled: true,
      updatedAt: '2026-10-20',
    },
    {
      id: 'RULE-06',
      codePrefix: 'NET-10',
      domain: '네트워크/방화벽',
      categories: ['네트워크/보안'],
      title: '관리자 원격 접속(SSH/HTTPS) 접근 제어 IP 화이트리스트 미적용',
      guide: 'KISA 네트워크 장비 취약점 N-02 · 보안관리자 전용 IP 대역만 관리 포트 허용',
      severity: '중',
      scriptLanguage: 'CLI / API',
      scriptBody:
        'show system admin | grep -E "trusthost|allowaccess"',
      enabled: true,
      updatedAt: '2026-10-20',
    },
    {
      id: 'RULE-07',
      codePrefix: 'WEB-09',
      domain: '웹/DB',
      categories: ['소프트웨어', '문서/데이터'],
      title: '관리자 페이지 HTTP 보안 헤더(CSP, HSTS, X-Frame-Options) 미설정',
      guide: 'KISA 웹 애플리케이션 보안 가이드 · TLS 1.2+ 강제 및 보안 응답 헤더 적용',
      severity: '중',
      scriptLanguage: 'Bash',
      scriptBody:
        'curl -sI https://internal-admin.secuflow.io | grep -iE "strict-transport-security|content-security-policy|x-frame-options"',
      enabled: true,
      updatedAt: '2026-11-18',
    },
    {
      id: 'RULE-08',
      codePrefix: 'DB-03',
      domain: '웹/DB',
      categories: ['소프트웨어', '문서/데이터'],
      title: '중요 개인정보 컬럼(연락처·계좌·주민번호) 저장 암호화 및 키 분리 점검',
      guide: 'ISMS-P 2.7.1 · 안전한 암호 알고리즘(AES-256/SHA-256) 적용 확인',
      severity: '상',
      scriptLanguage: 'Python',
      scriptBody:
        'SELECT table_name, column_name FROM information_schema.columns WHERE column_name ~* "(rrn|ssn|account_no|phone)"',
      enabled: true,
      updatedAt: '2026-11-18',
    },
  ];
}

export function createInitialOffboardingTemplates(): OffboardingTemplateItem[] {
  return [
    {
      id: 'TPL-01',
      type: 'ACCOUNT_REVOKE',
      title: '그룹웨어(SSO) 및 사내 메신저 접근 권한 차단',
      description: '퇴직일 당일 Okta/Google Workspace SSO 계정 비활성화 및 세션 강제 만료',
      enabled: true,
    },
    {
      id: 'TPL-02',
      type: 'ASSET_RETURN',
      title: '사원증·보안토큰(OTP) 및 법인카드 반납 확인',
      description: '물리 출입카드 및 하드웨어 보안키 회수 후 총무팀 대장 기록',
      enabled: true,
    },
    {
      id: 'TPL-03',
      type: 'NDA_SIGN',
      title: '퇴직자 정보보호 및 비밀유지 서약서(NDA) 전자서명 징구',
      description: '직무상 취득한 영업비밀 및 개인정보 파기·유출금지 서약 체결',
      enabled: true,
    },
  ];
}

// P2: 설계서 §3.3의 입사·부서이동·정기점검 체크리스트를 템플릿/항목으로 시드한다.
export function createInitialChecklistSeeds(): {
  templates: ChecklistTemplate[];
  items: ChecklistTemplateItem[];
} {
  const defs: Array<{
    id: string;
    category: ChecklistTemplate['category'];
    name: string;
    description: string;
    items: Array<{ title: string; description: string; role: RbacRole; dueDays: number; required?: boolean }>;
  }> = [
    {
      id: 'TPL-ONBOARD', category: 'ONBOARD', name: '입사 보안체크리스트',
      description: '신규 임직원 계정·권한·장비 지급 및 보안서약·교육 이수 확인',
      items: [
        { title: '임직원 기본정보 등록 및 소속·직무 확인', description: '인사 마스터에 입사일·부서·직무 등록', role: 'OWNER', dueDays: 0 },
        { title: '계정 생성 요청 및 승인', description: 'SSO/메일 계정 발급 신청·승인', role: 'SECURITY_ADMIN', dueDays: 1 },
        { title: '직무 기반 권한 부여', description: '최소권한 원칙에 따른 시스템 접근권한 부여', role: 'SECURITY_ADMIN', dueDays: 2 },
        { title: '단말 지급 및 자산번호 연결', description: '노트북·모바일 지급 후 자산 대장에 임직원 연결', role: 'ASSET_OWNER', dueDays: 2 },
        { title: '보안서약·개인정보보호 서약 체결', description: '서약서 징구 및 증적 첨부', role: 'OWNER', dueDays: 3 },
        { title: '보안·개인정보 교육 이수', description: '입사 교육 완료 증적 등록', role: 'SECURITY_ADMIN', dueDays: 7 },
        { title: '보안정책·업무규정 고지 확인', description: '정책 고지 및 수령 확인', role: 'SECURITY_ADMIN', dueDays: 3 },
        { title: '외부 SaaS·원격접속 사용 기준 안내', description: '섀도우 IT 방지 기준 고지', role: 'SECURITY_ADMIN', dueDays: 5 },
        { title: '보안 담당자 최종 확인', description: '전체 항목 증적 확인 후 최종 검토', role: 'SECURITY_ADMIN', dueDays: 10 },
      ],
    },
    {
      id: 'TPL-TRANSFER', category: 'TRANSFER', name: '부서·직무 변경 체크리스트',
      description: '기존 권한 회수 및 신규 직무 권한 승인 확인',
      items: [
        { title: '기존 부서·직무 권한 회수 확인', description: '이전 직무 접근권한 회수 증적', role: 'SECURITY_ADMIN', dueDays: 2 },
        { title: '신규 직무 권한 승인 및 부여', description: '결재 완료 후 신규 권한 부여', role: 'SECURITY_ADMIN', dueDays: 3 },
        { title: '보유 자산 소유자 확인 및 이관', description: '자산 대장 소유부서 갱신', role: 'ASSET_OWNER', dueDays: 3 },
        { title: '변경 사유·인사 이력 기록', description: 'EmployeeEvent에 부서이동 이력 기록', role: 'OWNER', dueDays: 1 },
      ],
    },
    {
      id: 'TPL-PERIODIC', category: 'PERIODIC', name: '재직 중 정기 보안점검',
      description: '반기별 교육·자산 실사·계정·특권 권한 재검토',
      items: [
        { title: '보안교육·서약 갱신', description: '정기 교육 이수 및 서약 갱신 증적', role: 'SECURITY_ADMIN', dueDays: 14 },
        { title: '자산 실사 및 사용자 확인', description: '배정 자산 실사 후 사용자 확인', role: 'ASSET_OWNER', dueDays: 14 },
        { title: '계정·권한 정기 검토', description: '미사용 계정·권한 회수 여부 검토', role: 'SECURITY_ADMIN', dueDays: 14 },
        { title: '특권 계정 검토', description: '관리자·특권 계정 목록 재검증', role: 'OWNER', dueDays: 14 },
      ],
    },
  ];

  const templates: ChecklistTemplate[] = [];
  const items: ChecklistTemplateItem[] = [];
  for (const def of defs) {
    templates.push({
      id: def.id, category: def.category, name: def.name,
      description: def.description, enabled: true,
    });
    def.items.forEach((item, idx) => {
      items.push({
        id: `${def.id}-I${String(idx + 1).padStart(2, '0')}`,
        templateId: def.id,
        title: item.title,
        description: item.description,
        required: item.required !== false,
        defaultAssigneeRole: item.role,
        dueDays: item.dueDays,
      });
    });
  }
  return { templates, items };
}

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

export function computeAuditHash(entry: Omit<AuditLogEntry, 'hash'>): string {
  const payload = [
    entry.seq,
    entry.ts,
    entry.actorId,
    entry.type,
    entry.detail,
    entry.prevHash,
  ].join('|');
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

export function verifyAuditChain(rows: ReadonlyArray<AuditLogEntry>): AuditVerificationResult {
  const sorted = [...rows].sort((a, b) => a.seq - a.seq);
  let prev = '0'.repeat(64);
  let expectedSeq = 1;
  for (const row of sorted) {
    // seq 공백·중복은 삭제·삽입 변조이므로 해시와 무관하게 즉시 실패 처리
    if (row.seq !== expectedSeq) {
      return {
        ok: false,
        totalRows: sorted.length,
        brokenAt: row.seq,
        latestHash: prev,
        verifiedAt: new Date().toISOString(),
      };
    }
    expectedSeq += 1;
    if (row.prevHash !== prev) {
      return {
        ok: false,
        totalRows: sorted.length,
        brokenAt: row.seq,
        latestHash: prev,
        verifiedAt: new Date().toISOString(),
      };
    }
    const expected = computeAuditHash({
      seq: row.seq,
      ts: row.ts,
      actorId: row.actorId,
      actorName: row.actorName,
      type: row.type,
      detail: row.detail,
      prevHash: row.prevHash,
    });
    if (expected !== row.hash) {
      return {
        ok: false,
        totalRows: sorted.length,
        brokenAt: row.seq,
        latestHash: prev,
        verifiedAt: new Date().toISOString(),
      };
    }
    prev = row.hash;
  }

  return {
    ok: true,
    totalRows: sorted.length,
    latestHash: prev,
    verifiedAt: new Date().toISOString(),
  };
}

export function appendAuditRow(
  db: PersistedDatabase,
  actorId: string,
  actorName: string,
  type: string,
  detail: string,
  tsOverride?: string
): AuditLogEntry {
  const sorted = [...db.auditLogs].sort((a, b) => a.seq - a.seq);
  const last = sorted[sorted.length - 1];
  const nextSeq = last ? last.seq + 1 : 1;
  const prevHash = last ? last.hash : '0'.repeat(64);
  const ts = tsOverride ?? new Date().toISOString();

  const unsigned: Omit<AuditLogEntry, 'hash'> = {
    seq: nextSeq,
    ts,
    actorId,
    actorName,
    type,
    detail,
    prevHash,
  };
  const entry: AuditLogEntry = {
    ...unsigned,
    hash: computeAuditHash(unsigned),
  };
  db.auditLogs.push(entry);
  return entry;
}

function createInitialShadowIts(): ShadowItItem[] {
  return [
    {
      id: 'SHW-001',
      appName: 'Cursor AI Pro (개인 계정 결제)',
      category: '생성형 AI',
      discoveredVia: '법인카드 내역',
      userId: 'MEM-02',
      dept: '개발팀',
      riskLevel: '상',
      dataExposure: '사내 API 소스코드 및 환경설정 파일 외부 전송 우려',
      status: '미승인(탐지)',
      detectedAt: '2026-11-28',
      linkedAssetId: null,
    },
    {
      id: 'SHW-002',
      appName: 'Notion 무료 워크스페이스 (외부 공유)',
      category: '협업 SaaS',
      discoveredVia: 'SSO 감사',
      userId: 'MEM-03',
      dept: '마케팅팀',
      riskLevel: '상',
      dataExposure: '캠페인 고객 리드 목록 및 제휴 단가표 보관 의심',
      status: '미승인(탐지)',
      detectedAt: '2026-11-20',
      linkedAssetId: null,
    },
    {
      id: 'SHW-003',
      appName: 'AnyDesk 원격 제어 클라이언트',
      category: '원격/개발도구',
      discoveredVia: 'EDR 탐지',
      userId: 'MEM-05',
      dept: 'IT팀',
      riskLevel: '중',
      dataExposure: '비인가 외부 원격 터널링 포트(TCP 7070) 통신 감지',
      status: '검토중',
      detectedAt: '2026-10-14',
      linkedAssetId: null,
    },
    {
      id: 'SHW-004',
      appName: 'Dropbox Personal 동기화 에이전트',
      category: '클라우드/스토리지',
      discoveredVia: '방화벽 로그',
      userId: 'MEM-04',
      dept: '재무팀',
      riskLevel: '상',
      dataExposure: '재무 결산 자료 외부 동기화 시도 차단 및 회수 완료',
      status: '차단완료',
      detectedAt: '2026-05-19',
      linkedAssetId: null,
      resolvedAt: '2026-05-20',
    },
  ];
}

function createInitialOpsReports(): OpsReport[] {
  return [
    {
      id: 'OPS-2026-001',
      title: '퇴직자 AWS IAM 장기 Access Key 잔존 및 비인가 Cursor AI Pro 사용 관찰',
      category: '변경·접근통제',
      stage: '관찰중',
      severity: '상',
      reporterId: 'MEM-05',
      dept: 'IT팀',
      rawInput:
        '12/02 일일 IAM 크롤링 결과 퇴직진행자 박지훈(MEM-02) 계정에 연결된 CLI Access Key가 최근 48시간 내 S3 버킷 조회 이력이 남아있음. 법인카드 내역에서도 개인 Cursor AI Pro 결제가 확인됨.',
      sourceType: '직접작성',
      cleanedSummary:
        '퇴직 진행 중인 개발팀 박지훈 계정의 AWS IAM Access Key 활성 상태 및 비인가 생성형 AI(Cursor AI Pro) 사용이 동시 포착되어 즉각 권한 회수 및 소스코드 유출 여부 관찰 중입니다.',
      observationNote:
        'CloudTrail 로그 90일 조회 및 Git 저장소 커밋 반출 여부 추적 중. 퇴직자 체크리스트(OFF-2026-02)와 실시간 연동 완료.',
      actionItems: [
        'AWS IAM Access Key 즉시 비활성화 및 세션 강제 만료',
        'Cursor AI Pro 내 사내 API 코드·환경변수 입력 이력 점검 및 차단',
        'SEC-0006 계정관리 시스템 취약점(CLD-01) 조치 증적 첨부',
      ],
      mappedAssetIds: ['SEC-0006', 'SEC-0001'],
      mappedLaws: ['개인정보보호법 제29조(안전조치의무)', 'ISMS-P 2.5.4(퇴직자 권한 회수)'],
      aiAssisted: false,
      createdAt: '2026-12-02T01:15:00.000Z',
      updatedAt: '2026-12-02T03:40:00.000Z',
    },
    {
      id: 'OPS-2026-002',
      title: '12월 1주차 방화벽·EDR 이상징후 및 웹 보안헤더 점검 결과 정리',
      category: '정기운영점검',
      stage: '정리완료',
      severity: '중',
      reporterId: 'MEM-01',
      dept: '보안팀',
      rawInput:
        '방화벽(SEC-0003) 아웃바운드 차단 건수 전주 대비 12% 감소. 다만 관리자 포털 일부 경로에 CSP/HSTS 헤더 누락(WEB-01)이 지속되어 개발팀 배포 일정 협의 완료.',
      sourceType: '직접작성',
      cleanedSummary:
        '경계 방화벽 및 EDR 관제 지표는 안정권이나, 문서관리시스템(SEC-0005) 및 웹 서비스 보안 응답 헤더 미적용 항목의 패치 일정(12/10)이 확정되었습니다.',
      observationNote:
        '특이 침해사고 정황 없음. WEB-01 취약점 조치 후 재스캔 예정.',
      actionItems: [
        'Nginx/ALB 응답 헤더(CSP, HSTS, X-Frame-Options) 일괄 적용',
        '방화벽 미지정 책임자(SEC-0003) 보안팀 정우성 담당자 할당 검토',
      ],
      mappedAssetIds: ['SEC-0003', 'SEC-0004', 'SEC-0005'],
      mappedLaws: ['정보통신망법 제45조(정보통신망의 안정성 확보)', 'ISMS-P 2.10.1'],
      aiAssisted: false,
      createdAt: '2026-12-01T08:20:00.000Z',
      updatedAt: '2026-12-01T16:10:00.000Z',
    },
    {
      id: 'OPS-2026-003',
      title: '2026년 하반기 개인정보 파기 배치 검증 및 AI 고지문 점검 보고',
      category: '개인정보·법무',
      stage: '보고완료',
      severity: '상',
      reporterId: 'MEM-06',
      dept: '법무팀',
      rawInput:
        '휴면·탈퇴 회원 DB 1년 경과 데이터 파기 배치 로그 대조 결과 34건 파기지연 발견하여 수동 파기 및 파기관리대장 보완. AI 추천/분류 기능 처리방침 제37조의2 고지 초안 검토 완료.',
      sourceType: '직접작성',
      cleanedSummary:
        '보유기간 경과 개인정보 파기 지연(34건)을 해소하고, 개정 개인정보보호법(자동화된 결정) 및 AI 기본법 고지 요건을 반영한 처리방침 개정안을 CISO에게 보고 완료했습니다.',
      observationNote:
        '파기대장 증적 확보 후 SoA 3.3.2 이행상태 업데이트 필요.',
      actionItems: [
        '개인정보 파기 자동화 스크립트 크론 알람(실패 시 슬랙/메일 통지) 적용',
        '개인정보 처리방침(SEC-0007)에 자동화된 결정 거부권·설명요구권 문구 게시',
      ],
      mappedAssetIds: ['SEC-0007'],
      mappedLaws: [
        '개인정보보호법 제21조(파기)',
        '개인정보보호법 제37조의2(자동화된 결정)',
        'AI 기본법 투명성 고지',
      ],
      aiAssisted: false,
      createdAt: '2026-11-29T05:00:00.000Z',
      updatedAt: '2026-11-30T09:00:00.000Z',
      reportedAt: '2026-11-30T09:00:00.000Z',
    },
  ];
}

function createInitialComplianceItems(): ComplianceItem[] {
  // 신규 워크스페이스 시드: 법규 평가가 이루어지지 않았으므로 '해당없음'(미평가)으로 초기화해
  // 입력 없이 '준수/미준수' 수치가 표시되는 가짜 상태를 방지한다(U-01).
  return [
    {
      id: 'LAW-PIPA-01',
      law: '개인정보보호법',
      article: '제34조 · 시행령 제39조·제40조',
      title: '개인정보 유출 인지 후 72시간 내 신고 및 정보주체 통지',
      deadlineOrCycle: '인지 시점부터 72시간 이내 (지체 없이)',
      requirement:
        '개인정보 분실·도난·유출 인지 시 72시간 이내 개인정보보호위원회 또는 KISA 신고 및 정보주체 개별 통지(1천명 이상·민감/고유식별정보·외부 해킹 시 신고 필수).',
      penaltySummary: '미신고·지연통지 시 최대 3천만 원 이하 과태료 및 전체 매출액 3% 이하 과징금(안전조치 위반 병합 시)',
      status: '해당없음',
      ownerId: 'MEM-06',
      evidenceNote: '침해·유출 72시간 대응 SOP 및 KISA 신고 서식 템플릿 비치 완료',
      mappedSoaCodes: ['2.11.1', '3.4.1'],
      lastReviewedAt: '2026-11-20',
    },
    {
      id: 'LAW-PIPA-02',
      law: '개인정보보호법',
      article: '제31조 · 시행령 제32조',
      title: '개인정보 보호책임자(CPO) 지정·이사회 의결 및 독립성·예산 보장',
      deadlineOrCycle: '연 1회 정기 점검 · 변경 시 지체 없이',
      requirement:
        '일정 규모 이상 사업자는 자격요건을 갖춘 CPO를 지정하여 이사회 의결·개인정보위 신고를 이행하고, 업무 독립성·전문인력·예산을 보장해야 합니다.',
      penaltySummary: 'CPO 미지정 시 1천만 원 이하 과태료 (2026년 인센티브 및 제재 강화 기준 적용)',
      status: '해당없음',
      ownerId: 'MEM-01',
      evidenceNote: '김종환 CISO/CPO 겸직 지정서 및 2026년 보안예산 승인 품의서',
      mappedSoaCodes: ['1.1.1'],
      lastReviewedAt: '2026-11-15',
    },
    {
      id: 'LAW-PIPA-03',
      law: '개인정보보호법',
      article: '제37조의2 (자동화된 결정)',
      title: 'AI 등 완전히 자동화된 결정에 대한 거부권·설명요구권 고지 및 대응',
      deadlineOrCycle: '상시 공개 · 요구 접수 후 지체 없이 조치',
      requirement:
        '채용·신용·계약 등 정보주체 권리·의무에 중대한 영향을 미치는 자동화된 결정 시 기준·절차·영향을 개인정보 처리방침 등에 사전 공개하고 거부·인적 재검토 절차를 보장해야 합니다.',
      penaltySummary: '시정명령 및 3천만 원 이하 과태료',
      status: '해당없음',
      ownerId: 'MEM-06',
      evidenceNote: '처리방침(SEC-0007) 개정 초안 작성 완료, 고객센터 설명요구 접수 양식 연동 필요',
      mappedSoaCodes: ['3.2.5', '3.4.1'],
      lastReviewedAt: '2026-11-29',
    },
    {
      id: 'LAW-PIPA-04',
      law: '개인정보보호법',
      article: '제21조 · 제29조 (파기·접속기록)',
      title: '보유기간 경과 개인정보 지체 없는 파기 및 접속기록 1~2년 이상 보관',
      deadlineOrCycle: '월간 파기 검증 · 접속기록 월 1회 이상 점검',
      requirement:
        '목적 달성·보유기간 경과 개인정보의 복구 불가능 파기(5일 내) 및 개인정보처리시스템 접속기록(접속일시·IP·수행업무) 1년(5만명 이상·민감정보 2년) 이상 안전 보관.',
      penaltySummary: '미파기 3천만 원 이하 과태료 · 안전조치 미흡 유출 시 전체 매출액 3% 이하 과징금',
      status: '해당없음',
      ownerId: 'MEM-05',
      evidenceNote: 'SoA 3.3.2 파기 자동화 배치 검증 미완 — 파기관리대장 보완 및 알람 설정 진행 중',
      mappedSoaCodes: ['3.3.2', '2.10.1'],
      lastReviewedAt: '2026-12-01',
    },
    {
      id: 'LAW-NET-01',
      law: '정보통신망법',
      article: '제48조의3 (침해사고의 신고)',
      title: '침해사고 인지 후 24시간 이내 과기정통부·KISA 신고 의무',
      deadlineOrCycle: '인지 시점부터 24시간 이내 (최초 신고 후 48시간 내 상세)',
      requirement:
        '해킹·랜섬웨어·DDoS·계정탈취 등 침해사고 발생 또는 징후 인지 시 24시간 내 과기정통부 또는 KISA(118)에 신고하고 피해 확산 방지 조치를 수행해야 합니다.',
      penaltySummary: '미신고·지연신고 시 3천만 원 이하 과태료 및 원인조사 방해 시 제재',
      status: '해당없음',
      ownerId: 'MEM-01',
      evidenceNote: 'EDR(SEC-0004) 24시간 경보 체계 및 침해사고 모의훈련 결과보고서 보유',
      mappedSoaCodes: ['2.11.1'],
      lastReviewedAt: '2026-11-25',
    },
    {
      id: 'LAW-NET-02',
      law: '정보통신망법',
      article: '제45조 · 제48조의4 (반복 침해·보안성 확보)',
      title: '반복 침해사고 예방 통제 및 KISA 취약점·로그 보존 협조',
      deadlineOrCycle: '분기별 취약점 진단 · 사고 시 원본 로그 즉시 보전',
      requirement:
        '주요 서버·클라우드·관리자 MFA·취약점 패치를 이행하여 동일·유사 침해사고 재발을 방지하고, 5년 이내 반복 침해사고 가중 과징금 리스크에 대비합니다.',
      penaltySummary: '고의·중과실 반복 침해사고 시 강화된 과징금·시정명령 및 정보보호 공시 불이익',
      status: '해당없음',
      ownerId: 'MEM-05',
      evidenceNote: 'AWS IAM MFA 미적용(CLD-01) 및 SSH root 접속(SRV-01) 고위험 취약점 조치 중',
      mappedSoaCodes: ['2.5.1', '2.10.1'],
      lastReviewedAt: '2026-12-02',
    },
    {
      id: 'LAW-AI-01',
      law: 'AI 기본법',
      article: '인공지능 기본법 투명성 확보 의무',
      title: 'AI 이용 사실 사전 고지 및 생성형 AI 산출물 표시(라벨/워터마크)',
      deadlineOrCycle: '서비스 제공 전 사전 고지 · 산출물 생성 시 상시 표시',
      requirement:
        '고영향 AI 또는 생성형 AI 기반 제품·서비스 제공 시 이용자에게 AI 활용 사실을 사전 고지하고, AI가 생성한 결과물임을 명확히 인식할 수 있는 표시를 부여합니다.',
      penaltySummary: '시정명령 및 최대 3천만 원 이하 과태료 (계도기간·시행령 기준 준수)',
      status: '해당없음',
      ownerId: 'MEM-01',
      evidenceNote: 'SecuFlow 내 모든 AI 코파일럿·요약 출력물에 "AI 생성 분석 초안 (담당자 검토 필요)" 명시 적용',
      mappedSoaCodes: ['3.2.5'],
      lastReviewedAt: '2026-12-02',
    },
    {
      id: 'LAW-AI-02',
      law: 'AI 기본법',
      article: '고영향 AI 책무 및 안전·신뢰 문서 보존',
      title: '고영향 AI 위험관리방안 수립·인적 관리감독 및 관련 문서 5년 보관',
      deadlineOrCycle: '도입·변경 전 평가 · 관련 문서 5년간 보관',
      requirement:
        '채용·신용·대출·의료·생체인식 등 고영향 AI 해당 여부를 사전 판별하고, 해당 시 위험관리방안·설명가능성 기준·사람에 의한 관리·감독(Human-in-the-loop) 체계를 5년 보관합니다.',
      penaltySummary: '사실조사·시정명령 및 미이행 시 과태료 부과 대상',
      status: '해당없음',
      ownerId: 'MEM-06',
      evidenceNote: '사내 임직원 비인가 AI 도구(Cursor AI Pro 등 섀도우 IT) 거버넌스 정책 수립 중',
      mappedSoaCodes: ['1.2.1', '1.2.3'],
      lastReviewedAt: '2026-12-02',
    },
    {
      id: 'LAW-ISMSP-01',
      law: 'ISMS-P · 기타',
      article: '정보통신망법 제47조 · ISMS-P 2.5.4',
      title: 'ISMS-P 인증 유지 및 퇴직자·외부인력 접근권한 즉시 회수',
      deadlineOrCycle: '연 1회 사후/갱신심사 · 퇴직 당일 권한 회수',
      requirement:
        'ISMS-P 인증 범위 내 자산·위험·운영명세서(SoA)를 현행화하고, 퇴직자 단말기·클라우드·비인가 SaaS 계정을 퇴직일 이전·당일 내 100% 회수 및 증적 보존.',
      penaltySummary: '인증 취소·미인증 과태료 3천만 원 이하 및 퇴직자 계정 유출 시 민·형사 책임',
      status: '해당없음',
      ownerId: 'MEM-01',
      evidenceNote: '퇴직진행 2건(박지훈, 이수진) 자산·계정 회수 추적 중 (반납 지연 건 포함)',
      mappedSoaCodes: ['2.5.4', '1.2.1'],
      lastReviewedAt: '2026-12-02',
    },
    {
      id: 'LAW-ISMSP-02',
      law: 'ISMS-P · 기타',
      article: '개인정보보호법 제26조 · 수탁사 관리',
      title: '개인정보 처리업무 위·수탁 계약 및 수탁사 정기 보안점검',
      deadlineOrCycle: '위탁 전 계약 체결 · 연 1회 이상 수탁사 관리·감독 점검',
      requirement:
        '클라우드·마케팅·결제 등 외부 수탁사에 대한 법정 위탁계약 필수 기재사항 반영, 처리방침 내 수탁사 공개, 연 1회 이상 보안 실태 점검 증적 보관.',
      penaltySummary: '수탁자 관리·감독 소홀로 인한 유출 시 위탁자 연대 행정처분·과징금',
      status: '해당없음',
      ownerId: 'MEM-06',
      evidenceNote: '주요 SaaS 수탁사 목록 대장화 및 연차 서면점검표 징구 완료',
      mappedSoaCodes: ['1.2.1', '3.2.5'],
      lastReviewedAt: '2026-11-18',
    },
  ];
}

function createInitialPeriodRecords(): PeriodStatsRecord[] {
  return [
    {
      periodId: '2025-1H',
      year: 2025,
      half: '1H',
      label: '2025년 상반기',
      totalAssets: 4,
      newAssets: 4,
      shadowItDetected: 5,
      shadowItResolved: 3,
      offboardingTotal: 3,
      offboardingOnTimePct: 67,
      vulnDetected: 11,
      vulnClosedPct: 45,
      avgRiskScore: 13.8,
      ismspReadinessPct: 48,
      targetReadinessPct: 55,
      targetMaxRiskScore: 12,
      reviewNote: '초기 정보자산 식별 및 수동 퇴직 점검 체계 도입',
      closed: true,
      closedBy: '김종환 (CISO)',
      closedAt: '2025-07-03T06:00:00.000Z',
    },
    {
      periodId: '2025-2H',
      year: 2025,
      half: '2H',
      label: '2025년 하반기',
      totalAssets: 6,
      newAssets: 2,
      shadowItDetected: 4,
      shadowItResolved: 3,
      offboardingTotal: 4,
      offboardingOnTimePct: 75,
      vulnDetected: 9,
      vulnClosedPct: 67,
      avgRiskScore: 11.5,
      ismspReadinessPct: 61,
      targetReadinessPct: 65,
      targetMaxRiskScore: 11,
      reviewNote: 'AWS IAM 및 EDR 연동으로 고위험 취약점 일부 해소',
      closed: true,
      closedBy: '김종환 (CISO)',
      closedAt: '2026-01-05T06:00:00.000Z',
    },
    {
      periodId: '2026-1H',
      year: 2026,
      half: '1H',
      label: '2026년 상반기',
      totalAssets: 8,
      newAssets: 3,
      shadowItDetected: 3,
      shadowItResolved: 3,
      offboardingTotal: 2,
      offboardingOnTimePct: 100,
      vulnDetected: 6,
      vulnClosedPct: 83,
      avgRiskScore: 9.8,
      ismspReadinessPct: 71,
      targetReadinessPct: 70,
      targetMaxRiskScore: 10,
      reviewNote: '상반기 개인정보 처리방침 현행화 및 퇴직자 자산 회수 100% 달성',
      closed: true,
      closedBy: '김종환 (CISO)',
      closedAt: '2026-07-02T05:30:00.000Z',
    },
    {
      periodId: '2026-2H',
      year: 2026,
      half: '2H',
      label: '2026년 하반기 (진행중)',
      totalAssets: 8,
      newAssets: 4,
      shadowItDetected: 3,
      shadowItResolved: 0,
      offboardingTotal: 3,
      offboardingOnTimePct: 33,
      vulnDetected: 8,
      vulnClosedPct: 25,
      avgRiskScore: 10.4,
      ismspReadinessPct: 76,
      targetReadinessPct: 85,
      targetMaxRiskScore: 9,
      reviewNote: 'ISMS-P 본심사 대비 섀도우 IT 통제 및 퇴직 승인 잠금 실운영 중',
      closed: false,
    },
  ];
}

export function createInitialDesignPartners(): DesignPartner[] {
  return [
    {
      id: 'PRT-01',
      companyName: '페이브릿지 (PayBridge)',
      segment: '핀테크·스타트업 (100~300명)',
      headcount: 145,
      contactRole: 'CISO 겸 인프라 리드',
      stage: '유료전환확정',
      targetTier: 'business',
      wtpMonthlyManwon: 135,
      baselineTierPriceManwon: 120,
      offboardingCasesTested: 6,
      approvalBlocksTriggered: 3,
      preventedLeakRisks: 5,
      avgTimeSavedHours: 4.5,
      valueValidationScore: 5,
      interviewSummary:
        '개발자 퇴직 시 개인 GitHub/AWS 키 누락으로 2차 감사 지적을 받았으나, SecuFlow 승인 차단 게이트로 3건의 미회수 토큰을 사전 탐지해 유료 전환을 확정했습니다.',
      keyObjectionOrRequest: 'Okta/Google Workspace 퇴직 계정 자동 비활성화 웹훅 연동 희망',
      lastInterviewAt: '2026-11-26',
    },
    {
      id: 'PRT-02',
      companyName: '클라우드노트 (CloudNote)',
      segment: 'IT·SaaS (30~100명)',
      headcount: 48,
      contactRole: '경영지원·보안총괄',
      stage: '가치검증완료',
      targetTier: 'starter',
      wtpMonthlyManwon: 19,
      baselineTierPriceManwon: 15,
      offboardingCasesTested: 4,
      approvalBlocksTriggered: 2,
      preventedLeakRisks: 3,
      avgTimeSavedHours: 3.2,
      valueValidationScore: 5,
      interviewSummary:
        '전담 보안팀 없이 총무팀이 퇴직 정산을 맡아 매번 메신저·엑셀 대조에 3시간씩 소요했으나, 미반납 노트북·섀도우 IT 해지 전 최종 승인이 잠기는 점에 월 19만 원까지 지불 의향을 확인했습니다.',
      keyObjectionOrRequest: '입사자 자산 지급 대장과 퇴직 체크리스트 원클릭 템플릿 추가 요청',
      lastInterviewAt: '2026-11-28',
    },
    {
      id: 'PRT-03',
      companyName: '넥스트로보틱스 (NextRobotics)',
      segment: 'IT·SaaS (30~100명)',
      headcount: 88,
      contactRole: '정보보호팀장',
      stage: '파일럿진행',
      targetTier: 'growth',
      wtpMonthlyManwon: 52,
      baselineTierPriceManwon: 45,
      offboardingCasesTested: 5,
      approvalBlocksTriggered: 2,
      preventedLeakRisks: 4,
      avgTimeSavedHours: 3.8,
      valueValidationScore: 4,
      interviewSummary:
        'ISMS-P 2.5.4 퇴직자 권한 회수 증적을 한 번에 출력하고 승인 차단 이력이 SHA-256 감사 로그로 남아 인증심사 대응 공수가 절반으로 감소했습니다.',
      keyObjectionOrRequest: '위험산식(A5) 기본 위협도와 고취약점 임계치 조직별 세부 조정 필요',
      lastInterviewAt: '2026-11-30',
    },
    {
      id: 'PRT-04',
      companyName: '트러스트시큐 컨설팅 (TrustSecu)',
      segment: '인증 컨설팅 파트너',
      headcount: 36,
      contactRole: 'ISMS-P 수석심사원·대표',
      stage: '가치검증완료',
      targetTier: 'business',
      wtpMonthlyManwon: 130,
      baselineTierPriceManwon: 120,
      offboardingCasesTested: 8,
      approvalBlocksTriggered: 4,
      preventedLeakRisks: 7,
      avgTimeSavedHours: 5.1,
      valueValidationScore: 5,
      interviewSummary:
        '고객사 12곳 ISMS-P 심사 준비 시 가장 많이 지적받는 항목이 퇴직자 권한 미회수와 SoA 갭 불일치입니다. 파트너 대시보드 번들 가격으로 월 130만 원 수용 의사를 밝혔습니다.',
      keyObjectionOrRequest: '멀티 테넌트 컨설턴트 전환 뷰 및 고객사별 반기 결산 리포트 일괄 출력',
      lastInterviewAt: '2026-12-01',
    },
    {
      id: 'PRT-05',
      companyName: '코리아핀솔루션 (KoreaFin Solution)',
      segment: '공공·금융 협력사',
      headcount: 320,
      contactRole: '정보보안실장',
      stage: '파일럿진행',
      targetTier: 'enterprise',
      wtpMonthlyManwon: 320,
      baselineTierPriceManwon: 300,
      offboardingCasesTested: 3,
      approvalBlocksTriggered: 1,
      preventedLeakRisks: 2,
      avgTimeSavedHours: 6.0,
      valueValidationScore: 4,
      interviewSummary:
        '원청사 보안 실사에서 외주·파견 인력 퇴직 시 계정 회수 증빙 요구가 강화되었으며, 직무분리(SoD) 서버 차단과 24h/72h 법정 보고 연동 가치가 높아 연간 계약 검토 중입니다.',
      keyObjectionOrRequest: '사내 전자결재(ERP) 승인 잠금 API 및 SIEM 감사 로그 연계',
      lastInterviewAt: '2026-12-02',
    },
  ];
}

export function recalculateBusinessFinancials(plan: BusinessPlanState): BusinessPlanState {
  const tierMap = new Map<PricingTierId, PricingTierConfig>();
  for (const tier of plan.pricingTiers) {
    tierMap.set(tier.id, tier);
  }

  const getBase = (id: PricingTierId) => tierMap.get(id)?.baselinePriceManwon ?? 0;
  const getCal = (id: PricingTierId) => tierMap.get(id)?.calibratedPriceManwon ?? 0;

  // Monthly churn retention factor applied smoothly across annual ramp (C9/C10 sensitivity)
  const churnPenalty = Math.max(0.7, 1 - (plan.monthlyChurnPct / 100) * 1.2);

  const financialYears: FinancialYearProjection[] = plan.financialYears.map((fy) => {
    const baselineMrrManwon = Math.round(
      fy.customers.starter * getBase('starter') +
        fy.customers.growth * getBase('growth') +
        fy.customers.business * getBase('business') +
        fy.customers.enterprise * getBase('enterprise')
    );
    const baselineArrManwon = baselineMrrManwon * 12;

    const rawCalibratedMrr =
      fy.customers.starter * getCal('starter') +
      fy.customers.growth * getCal('growth') +
      fy.customers.business * getCal('business') +
      fy.customers.enterprise * getCal('enterprise');

    // Baseline churn reference is 2.5%/mo (retention factor ~0.97)
    const relativeRetention = churnPenalty / (1 - (2.5 / 100) * 1.2);
    const calibratedMrrManwon = Math.round(rawCalibratedMrr * relativeRetention);
    const calibratedArrManwon = calibratedMrrManwon * 12;
    const calibratedNetProfitManwon = calibratedArrManwon - fy.annualCostManwon;

    return {
      ...fy,
      baselineMrrManwon,
      baselineArrManwon,
      calibratedMrrManwon,
      calibratedArrManwon,
      calibratedNetProfitManwon,
    };
  });

  return {
    ...plan,
    financialYears,
  };
}

export function calibrateBusinessPlanFromPartners(
  plan: BusinessPlanState,
  partners: DesignPartner[],
  sourceNote?: string
): BusinessPlanState {
  const nextTiers: PricingTierConfig[] = plan.pricingTiers.map((tier) => {
    const matched = partners.filter((p) => p.targetTier === tier.id && p.wtpMonthlyManwon > 0);
    if (matched.length === 0) {
      return {
        ...tier,
        interviewSampleCount: 0,
      };
    }
    const avgWtp = Math.round(
      matched.reduce((acc, p) => acc + p.wtpMonthlyManwon, 0) / matched.length
    );
    const diffPct = Math.round(
      ((avgWtp - tier.baselinePriceManwon) / Math.max(1, tier.baselinePriceManwon)) * 100
    );
    return {
      ...tier,
      calibratedPriceManwon: avgWtp,
      interviewSampleCount: matched.length,
      calibrationNote: `설계 파트너 ${matched.length}곳 평균 WTP(${avgWtp}만 원) 반영 (${
        diffPct >= 0 ? `+${diffPct}%` : `${diffPct}%`
      } vs 기존 C5)`,
    };
  });

  return recalculateBusinessFinancials({
    ...plan,
    pricingTiers: nextTiers,
    lastCalibratedAt: new Date().toISOString(),
    calibrationSourceNote:
      sourceNote ??
      `설계 파트너 ${partners.length}곳 퇴직 승인 차단 가치 검증 인터뷰 지불의향(WTP) 평균 자동 반영`,
  });
}

export function createInitialBusinessPlan(partners: DesignPartner[]): BusinessPlanState {
  const basePlan: BusinessPlanState = {
    pricingTiers: [
      {
        id: 'starter',
        name: 'Starter',
        headcountRange: '~50명',
        assetLimitLabel: '자산 200건 이하',
        targetBuyer: '창업자 · 총무/백오피스 겸직',
        baselinePriceManwon: 15,
        calibratedPriceManwon: 19,
        interviewSampleCount: 1,
        calibrationNote: '퇴직 승인 잠금 + 템플릿 기반 총무 공수 절감 반영 (+27%)',
      },
      {
        id: 'growth',
        name: 'Growth',
        headcountRange: '51~200명',
        assetLimitLabel: '자산 1,000건 이하',
        targetBuyer: '보안담당자 1명 · 인증 준비 시작',
        baselinePriceManwon: 45,
        calibratedPriceManwon: 52,
        interviewSampleCount: 1,
        calibrationNote: 'ISMS-P 2.5.4 증적 패키지 및 해시 감사 로그 가치 반영 (+16%)',
      },
      {
        id: 'business',
        name: 'Business',
        headcountRange: '201~500명',
        assetLimitLabel: '자산 무제한 · 다중부서',
        targetBuyer: 'CISO + 보안팀 / 컨설팅 번들',
        baselinePriceManwon: 120,
        calibratedPriceManwon: 133,
        interviewSampleCount: 2,
        calibrationNote: '핀테크/컨설팅 파트너 2곳 평균 WTP 반영 (+11%)',
      },
      {
        id: 'enterprise',
        name: 'Enterprise',
        headcountRange: '500명+',
        assetLimitLabel: '다법인 · 전담 SLA · API 연계',
        targetBuyer: '금융·공공·대기업 협력사',
        baselinePriceManwon: 300,
        calibratedPriceManwon: 320,
        interviewSampleCount: 1,
        calibrationNote: 'SoD 서버 통제 + 24h/72h 법규 대응 연동 수요 반영 (+7%)',
      },
    ],
    financialYears: [
      {
        year: 1,
        label: '1년차 말',
        customers: { starter: 30, growth: 22, business: 7, enterprise: 1 },
        annualCostManwon: 45000,
        baselineMrrManwon: 2580,
        baselineArrManwon: 30960,
        calibratedMrrManwon: 0,
        calibratedArrManwon: 0,
        calibratedNetProfitManwon: 0,
      },
      {
        year: 2,
        label: '2년차 말',
        customers: { starter: 70, growth: 55, business: 22, enterprise: 3 },
        annualCostManwon: 80000,
        baselineMrrManwon: 7065,
        baselineArrManwon: 84780,
        calibratedMrrManwon: 0,
        calibratedArrManwon: 0,
        calibratedNetProfitManwon: 0,
      },
      {
        year: 3,
        label: '3년차 말',
        customers: { starter: 150, growth: 170, business: 70, enterprise: 10 },
        annualCostManwon: 150000,
        baselineMrrManwon: 21300,
        baselineArrManwon: 255600,
        calibratedMrrManwon: 0,
        calibratedArrManwon: 0,
        calibratedNetProfitManwon: 0,
      },
    ],
    monthlyChurnPct: 2.5,
    targetPilotConversionPct: 40,
    lastCalibratedAt: '2026-12-02T09:00:00.000Z',
    calibrationSourceNote: '설계 파트너 5곳 파일럿 및 지불의향(WTP) 인터뷰 초기 교정값 반영',
  };

  return calibrateBusinessPlanFromPartners(basePlan, partners);
}

export function createInitialSeedDatabase(): PersistedDatabase {
  const initialPartners = createInitialDesignPartners();
  const db: PersistedDatabase = {
    tenant: {
      id: 'secuflow',
      name: '내 회사',
      docPrefix: 'SEC',
      doaThreshold: 9,
      defaultThreat: 2,
      highVulnCount: 2,
      allowOwnerSelfApprove: true,
    },
    members: [],
    departments: [],
    checklistTemplates: createInitialChecklistSeeds().templates,
    checklistTemplateItems: createInitialChecklistSeeds().items,
    checklistInstances: [],
    checklistTasks: [],
    approvalRequests: [],
    approvalSteps: [],
    approvalEvents: [],
    assetAssignments: [],
    employeeAccounts: [],
    assets: [],
    shadowIts: [],
    scanRules: createInitialScanRules(),
    vulnerabilities: [],
    offboardingTemplates: createInitialOffboardingTemplates(),
    offboardings: [],
    soaControls: [
      {
        code: '1.1.1',
        domain: '1. 관리체계 수립 및 운영',
        title: '경영진의 참여',
        applicable: '적용',
        status: '미이행',
        statement: '정보보호 최고책임자(CISO) 지정 및 반기별 정보보호위원회 보고 체계 운영',
        evidence: '정보보호위원회_회의록_2026H2.pdf',
      },
      {
        code: '1.2.1',
        domain: '1. 관리체계 수립 및 운영',
        title: '정보자산 식별',
        applicable: '적용',
        status: '미이행',
        statement: 'SecuFlow 정보자산 대장 및 섀도우 IT 탐지를 통해 전사 자산을 식별하고 CIA 등급 관리',
        evidence: 'SecuFlow 정보자산관리대장 (SEC-0001~0008)',
      },
      {
        code: '1.2.3',
        domain: '1. 관리체계 수립 및 운영',
        title: '위험 평가 및 처리계획 수립',
        applicable: '적용',
        status: '미이행',
        statement: '자산가치·위협·취약성 기반 위험평가 수행 및 DoA(9점) 초과 자산 위험처리계획 수립중',
        evidence: '위험분석_및_처리계획서_2026.pdf',
      },
      {
        code: '2.5.1',
        domain: '2. 보호대책 요구사항',
        title: '사용자 계정 관리',
        applicable: '적용',
        status: '미이행',
        statement: '입·퇴사자 인사정보 연동 계정 발급/회수 절차 운영 (AWS IAM MFA 일괄 적용 보완중)',
        evidence: '계정관리대장 및 Okta SSO 로그',
      },
      {
        code: '2.5.4',
        domain: '2. 보호대책 요구사항',
        title: '퇴직자 권한 회수',
        applicable: '적용',
        status: '미이행',
        statement: '퇴직 등록 시 보유 자산·섀도우 IT 자동 매핑 및 100% 회수 전 최종 승인 차단 통제 적용',
        evidence: '퇴직자_보안점검_확인서 (SecuFlow)',
      },
      {
        code: '2.5.6',
        domain: '2. 보호대책 요구사항',
        title: '접근권한 검토',
        applicable: '적용',
        status: '미이행',
        statement: '반기별 주요 시스템(DB, 클라우드, DMS) 접근권한 적정성 검토 및 불필요 권한 회수',
        evidence: '접근권한_정기점검_결과보고서.pdf',
      },
      {
        code: '2.6.1',
        domain: '2. 보호대책 요구사항',
        title: '네트워크 접근',
        applicable: '적용',
        status: '미이행',
        statement: '방화벽(FG-100F) 인바운드 ANY 허용 정책 세분화 및 망분리 통제 보완 필요',
        evidence: '방화벽_정책_점검표_미완료',
      },
      {
        code: '2.7.1',
        domain: '2. 보호대책 요구사항',
        title: '암호정책 적용',
        applicable: '적용',
        status: '미이행',
        statement: '개인정보 및 비밀번호 일방향/양방향 암호화 알고리즘 적용 및 키 관리 절차 수립',
        evidence: '암호화_적용_확인서.pdf',
      },
      {
        code: '2.10.1',
        domain: '2. 보호대책 요구사항',
        title: '보안시스템 운영',
        applicable: '적용',
        status: '미이행',
        statement: 'EDR, 방화벽, 서버 백신 실시간 모니터링 및 취약점 진단 주기적 수행',
        evidence: '보안관제_월간리포트.pdf',
      },
      {
        code: '2.11.1',
        domain: '2. 보호대책 요구사항',
        title: '사고 예방 및 대응체계',
        applicable: '적용',
        status: '미이행',
        statement: '침해사고 대응 매뉴얼 수립 및 연 1회 모의훈련 실시',
        evidence: '침해사고_모의훈련_결과보고서.pdf',
      },
      {
        code: '3.1.2',
        domain: '3. 개인정보 처리단계별 요구사항',
        title: '개인정보 수집 제한',
        applicable: '적용',
        status: '미이행',
        statement: '서비스 제공에 필요한 최소한의 개인정보만 수집하며 필수/선택 동의 구분',
        evidence: '회원가입_동의서_화면캡처.pdf',
      },
      {
        code: '3.2.5',
        domain: '3. 개인정보 처리단계별 요구사항',
        title: '개인정보 처리방침 공개',
        applicable: '적용',
        status: '미이행',
        statement: '법무팀 검토 완료된 개인정보 처리방침 홈페이지 첫 화면 하단 상시 공개',
        evidence: 'SEC-0007 개인정보 처리방침 문서',
      },
      {
        code: '3.3.2',
        domain: '3. 개인정보 처리단계별 요구사항',
        title: '개인정보 파기',
        applicable: '적용',
        status: '미이행',
        statement: '보유기간 경과 휴면/탈퇴 회원 DB 파기 자동화 배치 검증 및 파기관리대장 보완 필요',
        evidence: '개인정보_파기관리대장_초안',
      },
      {
        code: '3.4.1',
        domain: '3. 개인정보 처리단계별 요구사항',
        title: '정보주체 권리보장',
        applicable: '적용',
        status: '미이행',
        statement: '열람·정정·삭제·처리정지 요구 접수 및 10일 이내 조치 프로세스 운영',
        evidence: '정보주체_권리행사_처리대장.pdf',
      },
    ],
    selfCheckQuestions: [
      {
        id: 'SC-01',
        domain: '관리체계 기반',
        question: '정보보호 최고책임자(CISO) 및 개인정보 보호책임자(CPO)가 공식 지정되어 있습니까?',
        answer: 'NO',
        mappedControlCodes: ['1.1.1'],
      },
      {
        id: 'SC-02',
        domain: '관리체계 기반',
        question: '조직 내 모든 정보자산(서버, 클라우드, SaaS, 섀도우 IT 포함)의 목록과 보안중요도(CIA)가 최신화되어 있습니까?',
        answer: 'NO',
        mappedControlCodes: ['1.2.1'],
      },
      {
        id: 'SC-03',
        domain: '관리체계 기반',
        question: '연 1회 이상 전사 정보자산에 대한 위험평가를 수행하고 수용불가 위험에 대한 처리계획을 수립합니까?',
        answer: 'NO',
        mappedControlCodes: ['1.2.3'],
      },
      {
        id: 'SC-04',
        domain: '접근통제 · 퇴직관리',
        question: '임직원 퇴직 발생 시 지급된 단말기 반납과 클라우드·비인가 SaaS 계정 회수가 누락 없이 통제됩니까?',
        answer: 'NO',
        mappedControlCodes: ['2.5.4'],
      },
      {
        id: 'SC-05',
        domain: '접근통제 · 퇴직관리',
        question: '관리자 페이지 및 클라우드 콘솔(AWS 등) 접속 시 다중인증(MFA)이 의무 적용되어 있습니까?',
        answer: 'NO',
        mappedControlCodes: ['2.5.1'],
      },
      {
        id: 'SC-06',
        domain: '기술적 보호조치',
        question: '서버, 네트워크 장비, 웹 애플리케이션에 대한 정기 취약점 진단을 수행하고 미조치 항목을 추적합니까?',
        answer: 'NO',
        mappedControlCodes: ['2.10.1', '2.6.1'],
      },
      {
        id: 'SC-07',
        domain: '기술적 보호조치',
        question: '비밀번호, 주민등록번호, 계좌번호 등 주요 개인정보가 안전한 암호화 알고리즘으로 저장·전송됩니까?',
        answer: 'NO',
        mappedControlCodes: ['2.7.1'],
      },
      {
        id: 'SC-08',
        domain: '개인정보 생명주기',
        question: '개인정보 수집 시 필수·선택 항목을 구분하고 법정 고지사항을 명확히 안내하여 동의를 받습니까?',
        answer: 'NO',
        mappedControlCodes: ['3.1.2'],
      },
      {
        id: 'SC-09',
        domain: '개인정보 생명주기',
        question: '보유기간이 경과한 개인정보를 복구 불가능한 방법으로 지체 없이 파기하고 파기대장을 기록합니까?',
        answer: 'NO',
        mappedControlCodes: ['3.3.2'],
      },
      {
        id: 'SC-10',
        domain: '개인정보 생명주기',
        question: '개인정보 처리방침을 최신 현행화하여 홈페이지에 공개하고 변경 이력을 관리하고 있습니까?',
        answer: 'NO',
        mappedControlCodes: ['3.2.5'],
      },
    ],
    opsReports: [],
    complianceItems: createInitialComplianceItems(),
    auditLogs: [],
    issuedDocuments: [],
    periodRecords: [],
    designPartners: initialPartners,
    businessPlan: createInitialBusinessPlan(initialPartners),
  };

  return db;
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
    const seed = createInitialSeedDatabase();
    saveDatabase(seed);
    return seed;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;
    const seed = createInitialSeedDatabase();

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
    const seed = createInitialSeedDatabase();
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
