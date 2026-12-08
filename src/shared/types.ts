export type RbacRole = 'OWNER' | 'SECURITY_ADMIN' | 'ASSET_OWNER' | 'VIEWER' | 'AUDITOR';

export type MemberStatus = '재직중' | '퇴직진행' | '퇴직완료';

// P1 (조직·임직원 관리): 조직도 노드. parentId로 상하위 부서를 구성한다(1단계 이상 지원).
export interface Department {
  id: string;
  name: string;
  parentId?: string | null;
}

// P1 (조직·임직원 관리): 임직원 이력 이벤트. 입사/부서이동/권한변경/재직상태 변경을
// 추가(append-only)로 기록하여 이력 추적을 제공한다.
export type EmployeeEventKind = 'onboard' | 'transfer' | 'role_change' | 'status_change';
export interface EmployeeEvent {
  kind: EmployeeEventKind;
  at: number; // epoch ms
  from?: string;
  to: string;
}

export interface Member {
  id: string;
  name: string;
  email: string;
  dept: string; // 하위 호환용 부서명(문자열). departmentId가 조직도 기준이다
  roleTitle: string;
  rbacRole: RbacRole;
  status: MemberStatus;
  // P1: 조직도(Department) 연결. 기존 데이터는 로드 시 reconcileDepartments로 자동 보정
  departmentId?: string;
  // P1: 입사·부서이동·권한변경·상태 변경 이력(추가 전용)
  history?: EmployeeEvent[];
  // 서버 내부에만 저장되는 scrypt 해시. API 응답에서는 제거됨
  passwordHash?: string;
  // 초기/재설정(임시) 비밀번호로 로그인한 사용자: 내설정에서 비밀번호를 바꿀 때까지
  // 다른 API 사용이 차단된다. 공개 멤버 객체에는 포함되어 UI가 강제 모달을 띄울 수 있게 한다.
  mustChangePassword?: boolean;
  // 서버 측 세션 폐기 카운터: 로그아웃·비밀번호 재설정마다 1씩 올라 기존 토큰을 무효화한다.
  tokenVersion?: number; // 없으면 0으로 간주해 기존 계정과 이미 발급된 토큰이 그대로 호환된다
}

export type AssetCategory =
  | '하드웨어'
  | '클라우드/SaaS'
  | '소프트웨어'
  | '네트워크/보안'
  | '문서/데이터';

export type CiaGrade = '상' | '중' | '하';
export type AssetStatus = '운용중' | '반납대기' | '가용(보관)' | '폐기';
export type RiskTreatmentStrategy = '위험감소' | '위험수용' | '위험전가' | '위험회피';

export interface Asset {
  id: string;
  category: AssetCategory;
  name: string;
  serial: string;
  location: string;
  ownerId: string | null;
  cia: CiaGrade;
  status: AssetStatus;
  acquiredAt: string;
  threat: 1 | 2 | 3;
  treatment: RiskTreatmentStrategy;
  mappedControl: string;
  disposalReason?: string;
}

// P4 (자산·계정 생명주기): 지급·반납·이동 이력. 자산의 현재 ownerId와 별개로 추가 전용 기록
export type AssetAssignmentAction = 'ASSIGN' | 'RETURN' | 'TRANSFER' | 'DISPOSE';
export interface AssetAssignment {
  id: string;
  assetId: string;
  memberId: string | null; // RETURN/DISPOSE 시 null 가능
  action: AssetAssignmentAction;
  actorId: string;
  at: string;
  note?: string;
  approvalRequestId?: string; // P3 결재와 연결(승인 후 실행 증적)
}

// P4: 임직원 연결 계정/시스템 권한과 정기 재검토 상태
export type AccountStatus = 'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'PENDING';
export interface EmployeeAccount {
  id: string;
  memberId: string;
  provider: string; // SSO, Google Workspace, AWS, CRM ...
  username: string;
  privilege: string; // reader, admin ...
  status: AccountStatus;
  provisionedAt?: string;
  revokedAt?: string;
  lastReviewedAt?: string;
  reviewDueAt?: string; // 정기 검토 기한(만료 시 대시보드 위험 노출)
  note?: string;
}

export type ShadowItCategory =
  | '생성형 AI'
  | '협업 SaaS'
  | '클라우드/스토리지'
  | '원격/개발도구';

export type ShadowItSource =
  | '방화벽 로그'
  | '법인카드 내역'
  | 'SSO 감사'
  | 'EDR 탐지';

export type ShadowItStatus = '미승인(탐지)' | '검토중' | '공식편입' | '차단완료';

export interface ShadowItItem {
  id: string;
  appName: string;
  category: ShadowItCategory;
  discoveredVia: ShadowItSource;
  userId: string;
  dept: string;
  riskLevel: CiaGrade;
  dataExposure: string;
  status: ShadowItStatus;
  detectedAt: string;
  linkedAssetId: string | null;
  resolvedAt?: string;
}

export type VulnDomain = '서버/OS' | '네트워크/방화벽' | '클라우드/SaaS' | '웹/DB';
export type VulnStatus = '미조치' | '조치중' | '조치완료' | '예외승인';
export type ScanScriptLanguage = 'Bash' | 'PowerShell' | 'Python' | 'CLI / API';

export interface ScanRule {
  id: string;
  codePrefix: string;
  domain: VulnDomain;
  categories: AssetCategory[];
  title: string;
  guide: string;
  severity: CiaGrade;
  scriptLanguage: ScanScriptLanguage;
  scriptBody: string;
  enabled: boolean;
  updatedAt: string;
}

export interface Vulnerability {
  id: string;
  domain: VulnDomain;
  assetId: string;
  title: string;
  guide: string;
  severity: CiaGrade;
  status: VulnStatus;
  detectedAt: string;
  evidenceNote?: string;
  exceptionReason?: string;
  exceptionExpiresAt?: string;
}

// P3 (신청·결재 엔진): 설계서 §4.2 상태 모델
export type ApprovalStatus =
  | 'draft' | 'submitted' | 'reviewing'
  | 'approved' | 'rejected' | 'changes_requested'
  | 'processing' | 'completed' | 'cancelled' | 'expired';
export type ApprovalType =
  | 'ACCESS_GRANT' | 'ASSET_ISSUE' | 'ASSET_RETURN' | 'PRIVILEGED_ACCESS'
  | 'SECURITY_EXCEPTION' | 'DATA_EXPORT' | 'OFFBOARD_EXCEPTION' | 'RISK_ACCEPTANCE';
export type ApprovalDecision = 'approve' | 'reject' | 'request_changes';

export interface ApprovalRequest {
  id: string;
  tenantId: string;
  type: ApprovalType;
  requesterId: string;
  subjectMemberId?: string; // 신청 대상 임직원(본인 신청은 requesterId와 동일)
  subjectAssetId?: string;
  title: string;
  reason: string;
  payload: Record<string, unknown>; // 유형별 상세(권한 레벨, 자산 ID 등)
  status: ApprovalStatus;
  createdAt: string;
  updatedAt: string;
  currentStep: number;
  executedAt?: string;
  executedBy?: string;
  executionNote?: string;
}

export interface ApprovalStep {
  id: string;
  requestId: string;
  sequence: number;
  approverId: string; // 지정 결재자(역할 기반은 서버에서 해석)
  decision?: ApprovalDecision;
  comment?: string;
  decidedAt?: string;
}

export interface ApprovalEvent {
  id: string;
  requestId: string;
  actorId: string;
  eventType: string; // submit, decide, execute, cancel, reopen ...
  detail: string;
  createdAt: string;
}

// P2 (보안 체크리스트): 템플릿 → 인스턴스 → 태스크 3계층 모델.
// 기존 Offboarding/OffboardingTask는 퇴사 전용으로 유지하고, 입사·이동·정기점검은 이 모델을 사용한다.
export type ChecklistCategory = 'ONBOARD' | 'TRANSFER' | 'PERIODIC' | 'OFFBOARD';
export type ChecklistTaskStatus = '미착수' | '진행중' | '완료' | '해당없음' | '예외승인';

export interface ChecklistTemplate {
  id: string;
  category: ChecklistCategory;
  name: string;
  description: string;
  enabled: boolean;
}

export interface ChecklistTemplateItem {
  id: string;
  templateId: string;
  title: string;
  description: string;
  required: boolean;
  defaultAssigneeRole: RbacRole;
  dueDays: number; // 인스턴스 생성 시 기한 = 생성일 + dueDays
}

export interface ChecklistInstance {
  id: string;
  templateId: string;
  memberId: string;
  status: '진행중' | '완료' | '취소';
  createdBy: string;
  createdAt: string;
  dueDate?: string;
}

export interface ChecklistTask {
  id: string;
  instanceId: string;
  templateItemId: string;
  title: string;
  status: ChecklistTaskStatus;
  assigneeId?: string;
  dueDate?: string;
  evidenceNote?: string; // 증적 메모(완료·예외승인 시 필수)
  completedAt?: string;
  completedBy?: string;
}

export type TaskType = 'ACCOUNT_REVOKE' | 'ASSET_RETURN' | 'HANDOVER' | 'NDA_SIGN';

export interface OffboardingTemplateItem {
  id: string;
  type: TaskType;
  title: string;
  description: string;
  enabled: boolean;
}

export interface OffboardingTask {
  id: string;
  type: TaskType;
  title: string;
  linkedAssetId: string | null;
  linkedShadowItId?: string | null;
  completed: boolean;
  completedAt?: string;
  completedBy?: string;
}

export type OffboardingStatus = '진행중' | '지연' | '승인대기' | '승인완료';

export interface Offboarding {
  id: string;
  memberId: string;
  createdBy: string;
  resignationDate: string;
  status: OffboardingStatus;
  approvedBy: string | null;
  approvedAt?: string;
  blockedAttempts?: number;
  tasks: OffboardingTask[];
}

export type SoaStatus = '이행완료' | '부분이행' | '미이행';

export interface SoAControl {
  code: string;
  domain: string;
  title: string;
  applicable: '적용' | '미적용';
  status: SoaStatus;
  statement: string;
  evidence: string;
}

export type SelfCheckAnswer = 'YES' | 'PARTIAL' | 'NO';

export interface SelfCheckQuestion {
  id: string;
  domain: string;
  question: string;
  answer: SelfCheckAnswer;
  mappedControlCodes: string[];
}

export interface AuditLogEntry {
  seq: number;
  ts: string;
  actorId: string;
  actorName: string;
  type: string;
  detail: string;
  prevHash: string;
  hash: string;
}

export type DocumentType = 'ASSET' | 'OFFBOARDING' | 'RISK' | 'SOA' | 'EXEC_REPORT';

export type OpsCategory =
  | '정기운영점검'
  | '침해·이상징후'
  | '개인정보·법무'
  | '변경·접근통제'
  | 'AI·섀도우IT';

export type OpsStage = '접수됨' | '관찰중' | '정리완료' | '보고완료';

export interface OpsReport {
  id: string;
  title: string;
  category: OpsCategory;
  stage: OpsStage;
  severity: CiaGrade;
  reporterId: string;
  dept: string;
  rawInput: string;
  sourceType: '직접작성' | '파일업로드' | 'AI생성보고서';
  sourceFileName?: string;
  cleanedSummary: string;
  observationNote: string;
  actionItems: string[];
  mappedAssetIds: string[];
  mappedLaws: string[];
  aiAssisted: boolean;
  createdAt: string;
  updatedAt: string;
  reportedAt?: string;
}

export type ComplianceLaw =
  | '개인정보보호법'
  | '정보통신망법'
  | 'AI 기본법'
  | 'ISMS-P · 기타';

export type ComplianceStatus = '준수' | '보완필요' | '미준수' | '해당없음';

export interface ComplianceItem {
  id: string;
  law: ComplianceLaw;
  article: string;
  title: string;
  deadlineOrCycle: string;
  requirement: string;
  penaltySummary: string;
  status: ComplianceStatus;
  ownerId: string | null;
  evidenceNote: string;
  mappedSoaCodes: string[];
  lastReviewedAt: string;
}

export interface AiCopilotAction {
  label: string;
  tab: string;
}

export interface AiCopilotResponse {
  answer: string;
  recommendedActions: AiCopilotAction[];
  referencedLawNotes: string[];
  generatedAt: string;
}

export interface AiTriageResponse {
  title: string;
  category: OpsCategory;
  severity: CiaGrade;
  cleanedSummary: string;
  observationNote: string;
  actionItems: string[];
  mappedAssetIds: string[];
  mappedLaws: string[];
}

export interface AiExecutiveReportResponse {
  title: string;
  executiveSummary: string;
  keyRisks: string[];
  legalComplianceStatus: string;
  actionPlan: string[];
  fullReportMarkdown: string;
}

export interface AiComplianceReviewResponse {
  gapAnalysis: string;
  statutoryDeadlinesAndPenalties: string;
  remediationSteps: string[];
  sampleClauseOrNotice: string;
}

export interface IssuedDocument {
  id: string;
  docNo: string;
  docType: DocumentType;
  title: string;
  issuedAt: string;
  issuedBy: string;
  sha256: string;
  // ── 전자서명 워크플로 (구버전 문서에는 없음 = 발행 완료로 간주) ──
  createdById?: string; // 발행 요청자(기안자 후보)
  approvalStatus?: DocumentApprovalStatus;
  drafter?: DocumentSignature; // 기안자 서명(상신 시각)
  approverId?: string; // 지정 승인자(멤버 id)
  approver?: DocumentSignature; // 승인자 서명(승인 시각)
  rejection?: DocumentSignature; // 반려 서명(사유는 comment)
  snapshot: {
    tenantName: string;
    doaThreshold: number;
    assets?: Asset[];
    offboardings?: Array<Offboarding & { memberName: string; memberDept: string; memberRole: string }>;
    risks?: Array<{
      asset: Asset;
      assetValue: number;
      threat: number;
      vulnScore: number;
      riskScore: number;
      isUnacceptable: boolean;
    }>;
    soaControls?: SoAControl[];
    opsReports?: OpsReport[];
    complianceItems?: ComplianceItem[];
    executiveBrief?: string;
  };
}

// 보고서 전자서명 워크플로: 초안 → 기안자 서명·상신 → 승인자 서명(일자) → 공식 발행본
export type DocumentApprovalStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';

export interface DocumentSignature {
  memberId: string;
  name: string;
  dept: string;
  roleTitle: string;
  signature: string; // 서명란에 기입한 성명
  signedAt: string; // 서명 일시(ISO)
  comment?: string; // 승인 의견/반려 사유
}

export interface TenantConfig {
  // 테넌트 식별자(slug)
  id: string;
  name: string;
  docPrefix: string;
  doaThreshold: number;
  defaultThreat: 1 | 2 | 3;
  highVulnCount: number;
  allowOwnerSelfApprove: boolean;
  // P0 (직무분리): 관리자가 '본인 승인 허용'을 명시적으로 켰다는 마커.
  // 없으면 시드 테넌트는 서버 재시작 시에도 차단이 유지된다(안전 기본값).
  selfApproveExplicitlyEnabled?: boolean;
  // 운영사 내부 워크스페이스 여부
  isInternal?: boolean;
  // 요금제 및 사용량 한도
  plan?: 'starter' | 'growth' | 'business' | 'enterprise';
  assetLimit?: number;
  memberLimit?: number;
}

export interface AuditVerificationResult {
  ok: boolean;
  totalRows: number;
  brokenAt?: number;
  latestHash: string;
  verifiedAt: string;
}

export type PeriodPreset =
  | 'ALL'
  | 'RECENT_30'
  | '2026-2H'
  | '2026-1H'
  | '2026-YEAR'
  | '2025-2H'
  | '2025-1H'
  | '2025-YEAR';

export interface PeriodStatsRecord {
  periodId: string; // e.g. '2025-1H', '2025-2H', '2026-1H', '2026-2H'
  year: number;
  half: '1H' | '2H';
  label: string;
  totalAssets: number;
  newAssets: number;
  shadowItDetected: number;
  shadowItResolved: number;
  offboardingTotal: number;
  offboardingOnTimePct: number;
  vulnDetected: number;
  vulnClosedPct: number;
  avgRiskScore: number;
  ismspReadinessPct: number;
  targetReadinessPct: number;
  targetMaxRiskScore: number;
  reviewNote: string;
  closed: boolean;
  closedBy?: string;
  closedAt?: string;
}

export type PartnerSegment =
  | 'IT·SaaS (30~100명)'
  | '핀테크·스타트업 (100~300명)'
  | '인증 컨설팅 파트너'
  | '공공·금융 협력사';

export type PartnerPilotStage =
  | '인터뷰대기'
  | '파일럿진행'
  | '가치검증완료'
  | '유료전환확정';

export type PricingTierId = 'starter' | 'growth' | 'business' | 'enterprise';

export interface DesignPartner {
  id: string;
  companyName: string;
  segment: PartnerSegment;
  headcount: number;
  contactRole: string;
  stage: PartnerPilotStage;
  targetTier: PricingTierId;
  wtpMonthlyManwon: number;
  baselineTierPriceManwon: number;
  offboardingCasesTested: number;
  approvalBlocksTriggered: number;
  preventedLeakRisks: number;
  avgTimeSavedHours: number;
  valueValidationScore: 1 | 2 | 3 | 4 | 5;
  interviewSummary: string;
  keyObjectionOrRequest: string;
  lastInterviewAt: string;
}

export interface PricingTierConfig {
  id: PricingTierId;
  name: string;
  headcountRange: string;
  assetLimitLabel: string;
  targetBuyer: string;
  baselinePriceManwon: number;
  calibratedPriceManwon: number;
  interviewSampleCount: number;
  calibrationNote: string;
}

export interface FinancialYearProjection {
  year: 1 | 2 | 3;
  label: string;
  customers: {
    starter: number;
    growth: number;
    business: number;
    enterprise: number;
  };
  annualCostManwon: number;
  baselineMrrManwon: number;
  baselineArrManwon: number;
  calibratedMrrManwon: number;
  calibratedArrManwon: number;
  calibratedNetProfitManwon: number;
}

export interface BusinessPlanState {
  pricingTiers: PricingTierConfig[];
  financialYears: FinancialYearProjection[];
  monthlyChurnPct: number;
  targetPilotConversionPct: number;
  lastCalibratedAt: string;
  calibrationSourceNote: string;
}

export interface CoreSprintCheckItem {
  id: 'A5' | 'A6' | 'A7';
  codeTitle: string;
  summary: string;
  passed: boolean;
  details: string[];
  verifiedAt: string;
}

export interface CoreSprintVerificationResult {
  allPassed: boolean;
  verifiedAt: string;
  checks: CoreSprintCheckItem[];
}

export interface AiPartnerCalibrationResponse {
  executiveTakeaway: string;
  offboardingValueProofSummary: string;
  suggestedPricingAdjustments: Array<{
    tierId: PricingTierId;
    recommendedManwon: number;
    rationale: string;
  }>;
  nextSprintPriorities: string[];
  generatedAt: string;
}

export interface WorkspaceSnapshot {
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
  auditVerification: AuditVerificationResult;
}
