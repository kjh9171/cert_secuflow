import type {
  AiComplianceReviewResponse,
  AiCopilotResponse,
  AiExecutiveReportResponse,
  AiPartnerCalibrationResponse,
  AiTriageResponse,
  Asset,
  AssetCategory,
  AssetStatus,
  AuditVerificationResult,
  BusinessPlanState,
  CiaGrade,
  ComplianceItem,
  ComplianceLaw,
  ComplianceStatus,
  CoreSprintVerificationResult,
  DesignPartner,
  DocumentType,
  FinancialYearProjection,
  IssuedDocument,
  Member,
  Offboarding,
  OffboardingTask,
  OffboardingTemplateItem,
  OpsCategory,
  OpsReport,
  OpsStage,
  PartnerPilotStage,
  PartnerSegment,
  PeriodStatsRecord,
  PricingTierId,
  RbacRole,
  RiskTreatmentStrategy,
  ScanRule,
  ScanScriptLanguage,
  SelfCheckAnswer,
  SelfCheckQuestion,
  ShadowItCategory,
  ShadowItItem,
  ShadowItSource,
  SoAControl,
  SoaStatus,
  TaskType,
  TenantConfig,
  Vulnerability,
  VulnDomain,
  VulnStatus,
  WorkspaceSnapshot,
} from '../shared/types';

// Session Bearer token kept strictly in JS memory (never localStorage/sessionStorage)
let activeBearerToken: string | null = null;

export function setAuthToken(token: string | null) {
  activeBearerToken = token;
}

export class ApiError extends Error {
  status: number;
  code: string;
  workspace?: WorkspaceSnapshot;

  constructor(
    status: number,
    code: string,
    message: string,
    workspace?: WorkspaceSnapshot
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.workspace = workspace;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (activeBearerToken) {
    headers['Authorization'] = `Bearer ${activeBearerToken}`;
  }
  const res = await fetch(path, {
    ...init,
    headers: {
      ...headers,
      ...(init?.headers as Record<string, string> | undefined),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      res.status,
      typeof data.code === 'string' ? data.code : 'REQUEST_FAILED',
      typeof data.message === 'string' ? data.message : '요청을 처리할 수 없습니다.',
      data.workspace as WorkspaceSnapshot | undefined
    );
  }
  return data as T;
}

// 이메일+비밀번호 로그인: 토큰은 JS 메모리에만 보관
export async function loginWithPassword(email: string, password: string) {
  const res = await request<{ token: string; member: Member }>('/api/auth/session', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  setAuthToken(res.token);
  return res;
}

// 개발 환경 전용 운영자 전환(프로덕션에서는 서버가 404 반환)
export async function impersonate(memberId: string) {
  const res = await request<{ token: string; member: Member }>('/api/auth/impersonate', {
    method: 'POST',
    body: JSON.stringify({ memberId }),
  });
  setAuthToken(res.token);
  return res;
}

// 본인 비밀번호 변경
export function changePassword(oldPassword: string, newPassword: string) {
  return request<{ ok: boolean }>('/api/auth/password', {
    method: 'POST',
    body: JSON.stringify({ oldPassword, newPassword }),
  });
}

// 비밀번호 재설정 요청 (이메일로 토큰 발송)
// 개발 환경: 토큰을 응답에 포함하여 UI에서 3단계(이메일→토큰→새비밀번호)로 완료. 프로덕션: 토큰 불포함
export function requestPasswordReset(email: string) {
  return request<{ ok: boolean; message: string; token?: string }>('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

// 비밀번호 재설정 확인 (토큰으로 새 비밀번호 설정)
export function confirmPasswordReset(token: string, newPassword: string) {
  return request<{ ok: boolean; message: string }>('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, newPassword }),
  });
}

// 계정 찾기 (이메일로 가입된 계정 정보 조회)
export function findAccount(email: string) {
  return request<{ id: string; name: string; email: string; dept: string; rbacRole: RbacRole; status: string }>('/api/auth/find-account', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

// 실제 자기 회원가입: 이메일+비밀번호(+이름/부서)로 임직원 계정 생성 후 자동 로그인
export async function signup(payload: {
  name: string;
  email: string;
  password: string;
  dept: string;
  rbacRole: RbacRole;
  bootstrapToken?: string;
}) {
  const res = await request<{ token: string; member: Member }>('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setAuthToken(res.token);
  return res;
}

// 관리자: 임직원 정보 수정(권한 등급·연락처·초기 비밀번호)
export async function updateMember(
  memberId: string,
  payload: {
    name: string;
    email: string;
    dept: string;
    roleTitle: string;
    rbacRole: RbacRole;
    status?: string;
    password?: string;
  }
) {
  return request<{ member: Member; workspace: WorkspaceSnapshot }>(`/api/members/${memberId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

// 관리자: 임직원 삭제
export async function deleteMember(memberId: string) {
  return request<{ ok: boolean; workspace: WorkspaceSnapshot }>(`/api/members/${memberId}`, {
    method: 'DELETE',
  });
}

export function fetchWorkspace() {
  return request<WorkspaceSnapshot>('/api/workspace');
}

export function createMember(payload: {
  name: string;
  email: string;
  dept: string;
  roleTitle: string;
  rbacRole: RbacRole;
}) {
  return request<{ member: Member; workspace: WorkspaceSnapshot }>('/api/members', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function createAsset(payload: {
  category: AssetCategory;
  cia: CiaGrade;
  name: string;
  serial: string;
  location: string;
  ownerId: string | null;
}) {
  return request<{ asset: Asset; workspace: WorkspaceSnapshot }>('/api/assets', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateAsset(
  assetId: string,
  payload: {
    ownerId?: string | null;
    status?: AssetStatus;
    cia?: CiaGrade;
    disposalReason?: string;
  }
) {
  return request<{ asset: Asset; workspace: WorkspaceSnapshot }>(
    `/api/assets/${encodeURIComponent(assetId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export function createShadowIt(payload: {
  appName: string;
  category: ShadowItCategory;
  discoveredVia: ShadowItSource;
  userId: string;
  riskLevel: CiaGrade;
  dataExposure: string;
}) {
  return request<{ item: ShadowItItem; workspace: WorkspaceSnapshot }>('/api/shadow-it', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function actionShadowIt(id: string, action: 'PROMOTE' | 'BLOCK' | 'REVIEW') {
  return request<{ item: ShadowItItem; workspace: WorkspaceSnapshot }>(
    `/api/shadow-it/${encodeURIComponent(id)}/action`,
    {
      method: 'PATCH',
      body: JSON.stringify({ action }),
    }
  );
}

export function createOffboarding(payload: { memberId: string; resignationDate: string }) {
  return request<{ offboarding: Offboarding; workspace: WorkspaceSnapshot }>(
    '/api/offboardings',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function toggleOffboardingTask(
  offboardingId: string,
  taskId: string,
  completed: boolean
) {
  return request<{ offboarding: Offboarding; workspace: WorkspaceSnapshot }>(
    `/api/offboardings/${encodeURIComponent(offboardingId)}/tasks/${encodeURIComponent(
      taskId
    )}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ completed }),
    }
  );
}

export function addOffboardingTask(
  offboardingId: string,
  payload: { title: string; type: TaskType }
) {
  return request<{ task: OffboardingTask; workspace: WorkspaceSnapshot }>(
    `/api/offboardings/${encodeURIComponent(offboardingId)}/tasks`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function updateOffboardingTaskItem(
  offboardingId: string,
  taskId: string,
  payload: { title: string; type?: TaskType }
) {
  return request<{ task: OffboardingTask; workspace: WorkspaceSnapshot }>(
    `/api/offboardings/${encodeURIComponent(offboardingId)}/tasks/${encodeURIComponent(
      taskId
    )}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
}

export function deleteOffboardingTaskItem(offboardingId: string, taskId: string) {
  return request<{ workspace: WorkspaceSnapshot }>(
    `/api/offboardings/${encodeURIComponent(offboardingId)}/tasks/${encodeURIComponent(
      taskId
    )}`,
    {
      method: 'DELETE',
    }
  );
}

export function approveOffboarding(offboardingId: string) {
  return request<{ offboarding: Offboarding; workspace: WorkspaceSnapshot }>(
    `/api/offboardings/${encodeURIComponent(offboardingId)}/approve`,
    {
      method: 'POST',
    }
  );
}

export function createVulnerability(payload: {
  domain: VulnDomain;
  assetId: string;
  title: string;
  guide: string;
  severity: CiaGrade;
}) {
  return request<{ vulnerability: Vulnerability; workspace: WorkspaceSnapshot }>(
    '/api/vulnerabilities',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function updateVulnerability(
  vulnId: string,
  payload: {
    domain?: VulnDomain;
    assetId?: string;
    title?: string;
    guide?: string;
    severity?: CiaGrade;
  }
) {
  return request<{ vulnerability: Vulnerability; workspace: WorkspaceSnapshot }>(
    `/api/vulnerabilities/${encodeURIComponent(vulnId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
}

export function deleteVulnerability(vulnId: string) {
  return request<{ workspace: WorkspaceSnapshot }>(
    `/api/vulnerabilities/${encodeURIComponent(vulnId)}`,
    {
      method: 'DELETE',
    }
  );
}

export function updateVulnerabilityStatus(
  vulnId: string,
  payload: {
    status: VulnStatus;
    evidenceNote?: string;
    exceptionReason?: string;
    exceptionExpiresAt?: string;
  }
) {
  return request<{
    vulnerability: Vulnerability;
    prevScore: number | null;
    nextScore: number | null;
    workspace: WorkspaceSnapshot;
  }>(`/api/vulnerabilities/${encodeURIComponent(vulnId)}/status`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function runAssetScan(assetId: string) {
  return request<{
    detected: Vulnerability | null;
    clean: boolean;
    checkedRulesCount: number;
    workspace: WorkspaceSnapshot;
  }>(`/api/assets/${encodeURIComponent(assetId)}/scans`, {
    method: 'POST',
  });
}

export function updateRiskConfig(payload: {
  doaThreshold: number;
  defaultThreat?: 1 | 2 | 3;
  highVulnCount?: number;
}) {
  return request<{ tenant: TenantConfig; workspace: WorkspaceSnapshot }>(
    '/api/risks/config',
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
}

export function updateRiskTreatment(
  assetId: string,
  payload: {
    treatment?: RiskTreatmentStrategy;
    mappedControl?: string;
    threat?: 1 | 2 | 3;
  }
) {
  return request<{ asset: Asset; workspace: WorkspaceSnapshot }>(
    `/api/risks/${encodeURIComponent(assetId)}/treatment`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export function createSoaControl(payload: {
  code: string;
  domain: string;
  title: string;
  applicable: '적용' | '미적용';
  statement: string;
  evidence?: string;
}) {
  return request<{ control: SoAControl; workspace: WorkspaceSnapshot }>('/api/admin/soa', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateSoaControl(
  code: string,
  payload: {
    status?: SoaStatus;
    evidence?: string;
    statement?: string;
    domain?: string;
    title?: string;
    applicable?: '적용' | '미적용';
  }
) {
  return request<{ workspace: WorkspaceSnapshot }>(
    `/api/soa/${encodeURIComponent(code)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export function deleteSoaControl(code: string) {
  return request<{ workspace: WorkspaceSnapshot }>(
    `/api/admin/soa/${encodeURIComponent(code)}`,
    {
      method: 'DELETE',
    }
  );
}

export function updateSelfCheckAnswer(questionId: string, answer: SelfCheckAnswer) {
  return request<{ workspace: WorkspaceSnapshot }>('/api/selfcheck', {
    method: 'PUT',
    body: JSON.stringify({ questionId, answer }),
  });
}

export function resetSelfCheckAnswers() {
  return request<{ workspace: WorkspaceSnapshot }>('/api/selfcheck', {
    method: 'PUT',
    body: JSON.stringify({ reset: true }),
  });
}

export function applySelfCheckToSoa() {
  return request<{
    updatedCodes: string[];
    stats: { earned: number; maxCount: number; pct: number };
    workspace: WorkspaceSnapshot;
  }>('/api/selfcheck/apply', {
    method: 'POST',
  });
}

export function createScanRule(payload: {
  codePrefix: string;
  domain: VulnDomain;
  categories: AssetCategory[];
  title: string;
  guide: string;
  severity: CiaGrade;
  scriptLanguage: ScanScriptLanguage;
  scriptBody: string;
  enabled?: boolean;
}) {
  return request<{ rule: ScanRule; workspace: WorkspaceSnapshot }>('/api/admin/scan-rules', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateScanRule(
  id: string,
  payload: Partial<{
    codePrefix: string;
    domain: VulnDomain;
    categories: AssetCategory[];
    title: string;
    guide: string;
    severity: CiaGrade;
    scriptLanguage: ScanScriptLanguage;
    scriptBody: string;
    enabled: boolean;
  }>
) {
  return request<{ rule: ScanRule; workspace: WorkspaceSnapshot }>(
    `/api/admin/scan-rules/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
}

export function deleteScanRule(id: string) {
  return request<{ workspace: WorkspaceSnapshot }>(
    `/api/admin/scan-rules/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    }
  );
}

export function createSelfCheckQuestion(payload: {
  domain: string;
  question: string;
  mappedControlCodes: string[];
}) {
  return request<{ question: SelfCheckQuestion; workspace: WorkspaceSnapshot }>(
    '/api/admin/selfcheck-questions',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function updateSelfCheckQuestion(
  id: string,
  payload: Partial<{
    domain: string;
    question: string;
    mappedControlCodes: string[];
  }>
) {
  return request<{ question: SelfCheckQuestion; workspace: WorkspaceSnapshot }>(
    `/api/admin/selfcheck-questions/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
}

export function deleteSelfCheckQuestion(id: string) {
  return request<{ workspace: WorkspaceSnapshot }>(
    `/api/admin/selfcheck-questions/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    }
  );
}

export function createOffboardingTemplate(payload: {
  type: TaskType;
  title: string;
  description?: string;
  enabled?: boolean;
}) {
  return request<{ template: OffboardingTemplateItem; workspace: WorkspaceSnapshot }>(
    '/api/admin/offboarding-templates',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function updateOffboardingTemplate(
  id: string,
  payload: Partial<{
    type: TaskType;
    title: string;
    description: string;
    enabled: boolean;
  }>
) {
  return request<{ template: OffboardingTemplateItem; workspace: WorkspaceSnapshot }>(
    `/api/admin/offboarding-templates/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
}

export function deleteOffboardingTemplate(id: string) {
  return request<{ workspace: WorkspaceSnapshot }>(
    `/api/admin/offboarding-templates/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    }
  );
}

export function updatePeriodStats(
  periodId: string,
  payload: {
    targetReadinessPct?: number;
    targetMaxRiskScore?: number;
    reviewNote?: string;
    closed?: boolean;
  }
) {
  return request<{ record: PeriodStatsRecord; workspace: WorkspaceSnapshot }>(
    `/api/stats/period/${encodeURIComponent(periodId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
}

export function createOpsReport(payload: {
  title: string;
  category: OpsCategory;
  stage?: OpsStage;
  severity: CiaGrade;
  rawInput: string;
  sourceType?: '직접작성' | '파일업로드' | 'AI생성보고서';
  sourceFileName?: string;
  cleanedSummary?: string;
  observationNote?: string;
  actionItems?: string[];
  mappedAssetIds?: string[];
  mappedLaws?: string[];
  aiAssisted?: boolean;
}) {
  return request<{ report: OpsReport; workspace: WorkspaceSnapshot }>('/api/ops-reports', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateOpsReport(
  id: string,
  payload: Partial<{
    title: string;
    category: OpsCategory;
    stage: OpsStage;
    severity: CiaGrade;
    cleanedSummary: string;
    observationNote: string;
    actionItems: string[];
    mappedAssetIds: string[];
    mappedLaws: string[];
    aiAssisted: boolean;
  }>
) {
  return request<{ report: OpsReport; workspace: WorkspaceSnapshot }>(
    `/api/ops-reports/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export function deleteOpsReport(id: string) {
  return request<{ workspace: WorkspaceSnapshot }>(
    `/api/ops-reports/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    }
  );
}

export function createComplianceItem(payload: {
  law: ComplianceLaw;
  article: string;
  title: string;
  deadlineOrCycle?: string;
  requirement: string;
  penaltySummary?: string;
  status?: ComplianceStatus;
  ownerId?: string | null;
  evidenceNote?: string;
  mappedSoaCodes?: string[];
}) {
  return request<{ item: ComplianceItem; workspace: WorkspaceSnapshot }>('/api/compliance', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateComplianceItem(
  id: string,
  payload: {
    status?: ComplianceStatus;
    evidenceNote?: string;
    ownerId?: string | null;
  }
) {
  return request<{ item: ComplianceItem; workspace: WorkspaceSnapshot }>(
    `/api/compliance/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export function askAiCopilot(
  question: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }> = []
) {
  return request<AiCopilotResponse>('/api/ai/copilot', {
    method: 'POST',
    body: JSON.stringify({ question, history }),
  });
}

export function aiTriageOpsText(rawText: string, titleHint?: string) {
  return request<AiTriageResponse>('/api/ai/triage-ops', {
    method: 'POST',
    body: JSON.stringify({ rawText, titleHint }),
  });
}

export function aiGenerateExecReport(periodLabel: string, focusNotes?: string) {
  return request<AiExecutiveReportResponse>('/api/ai/generate-report', {
    method: 'POST',
    body: JSON.stringify({ periodLabel, focusNotes }),
  });
}

export function aiReviewComplianceItem(complianceId: string, scenarioNote?: string) {
  return request<AiComplianceReviewResponse>('/api/ai/compliance-review', {
    method: 'POST',
    body: JSON.stringify({ complianceId, scenarioNote }),
  });
}

export function issueDocument(docType: DocumentType, executiveBrief?: string) {
  return request<{ issued: IssuedDocument; workspace: WorkspaceSnapshot }>(
    `/api/documents/${encodeURIComponent(docType)}/issue`,
    {
      method: 'POST',
      body: JSON.stringify(executiveBrief ? { executiveBrief } : {}),
    }
  );
}

export function verifyAuditLogs() {
  return request<AuditVerificationResult>('/api/audit/verify');
}

export function updateTenantSettings(payload: {
  name: string;
  docPrefix: string;
  allowOwnerSelfApprove: boolean;
}) {
  return request<{ tenant: TenantConfig; workspace: WorkspaceSnapshot }>('/api/tenant', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function verifyCoreSprintChecks() {
  return request<CoreSprintVerificationResult & { workspace: WorkspaceSnapshot }>(
    '/api/sprint/verify-core',
    {
      method: 'POST',
    }
  );
}

export function createDesignPartner(payload: {
  companyName: string;
  segment: PartnerSegment;
  headcount: number;
  contactRole: string;
  stage: PartnerPilotStage;
  targetTier: PricingTierId;
  wtpMonthlyManwon: number;
  offboardingCasesTested?: number;
  approvalBlocksTriggered?: number;
  preventedLeakRisks?: number;
  avgTimeSavedHours?: number;
  valueValidationScore?: 1 | 2 | 3 | 4 | 5;
  interviewSummary?: string;
  keyObjectionOrRequest?: string;
}) {
  return request<{ partner: DesignPartner; workspace: WorkspaceSnapshot }>('/api/partners', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateDesignPartner(
  id: string,
  payload: Partial<{
    stage: PartnerPilotStage;
    targetTier: PricingTierId;
    wtpMonthlyManwon: number;
    offboardingCasesTested: number;
    approvalBlocksTriggered: number;
    preventedLeakRisks: number;
    avgTimeSavedHours: number;
    valueValidationScore: 1 | 2 | 3 | 4 | 5;
    interviewSummary: string;
    keyObjectionOrRequest: string;
  }>
) {
  return request<{ partner: DesignPartner; workspace: WorkspaceSnapshot }>(
    `/api/partners/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export function deleteDesignPartner(id: string) {
  return request<{ workspace: WorkspaceSnapshot }>(
    `/api/partners/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    }
  );
}

export function updateBusinessPricing(payload: {
  tiers: Array<{
    id: PricingTierId;
    calibratedPriceManwon: number;
    calibrationNote?: string;
  }>;
  calibrationSourceNote?: string;
}) {
  return request<{ businessPlan: BusinessPlanState; workspace: WorkspaceSnapshot }>(
    '/api/business/pricing',
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
}

export function updateBusinessFinancials(payload: {
  monthlyChurnPct?: number;
  targetPilotConversionPct?: number;
  financialYears?: Array<{
    year: 1 | 2 | 3;
    customers: FinancialYearProjection['customers'];
    annualCostManwon: number;
  }>;
}) {
  return request<{ businessPlan: BusinessPlanState; workspace: WorkspaceSnapshot }>(
    '/api/business/financials',
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
}

export function calibrateBusinessFromPartners(sourceNote?: string) {
  return request<{ businessPlan: BusinessPlanState; workspace: WorkspaceSnapshot }>(
    '/api/business/calibrate',
    {
      method: 'POST',
      body: JSON.stringify(sourceNote ? { sourceNote } : {}),
    }
  );
}

export function aiPartnerCalibration() {
  return request<AiPartnerCalibrationResponse>('/api/ai/partner-calibration', {
    method: 'POST',
  });
}
