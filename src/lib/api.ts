import type {
  AccountStatus,
  AiComplianceReviewResponse,
  AiCopilotResponse,
  AiExecutiveReportResponse,
  AiPartnerCalibrationResponse,
  AiTriageResponse,
  Asset,
  AssetCategory,
  AssetStatus,
  AssetAssignmentAction,
  ApprovalDecision,
  ApprovalRequest,
  ApprovalStatus,
  ApprovalType,
  AuditVerificationResult,
  BusinessPlanState,
  ChecklistCategory,
  ChecklistInstance,
  ChecklistTask,
  ChecklistTaskStatus,
  ChecklistTemplate,
  ChecklistTemplateItem,
  CiaGrade,
  ComplianceItem,
  Department,
  EmployeeAccount,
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

// 로그아웃: 서버 세션을 종료하고 클라이언트에 보관 중인 토큰을 즉시 제거함
export async function logout(): Promise<void> {
  // 서버 호출이 실패하더라도 화면의 토큰은 반드시 지워야 공용 PC 세션이 남지 않게 함
  try {
    await request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  } finally {
    // 메모리에 보관 중인 Bearer 토큰을 비워 이후 요청이 인증 없이 나가게 함
    setAuthToken(null);
  }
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

// 계정 찾기: 이메일로 가입된 계정이 있으면 관리자에게 텔레그램으로 상세 정보를 전달한다.
// 보안: 미인증 사용자에게 계정 상세(성명·부서·권한 등급 등)를 반환하지 않고,
// 접수 완료 안내 메시지만 반환해 계정의 존재/정보 열거를 막는다.
export function findAccount(email: string) {
  return request<{ ok: boolean; message: string }>('/api/auth/find-account', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

// 이용자 회원가입: 이메일+비밀번호(+이름/부서)로 계정 생성 후 자동 로그인.
// 플랫폼 관리자(OWNER)는 이 경로로 만들 수 없으며 별도 관리자 콘솔에서만 관리한다.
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

// ── 문서 전자서명 워크플로 ──
export function fetchDocuments() {
  return request<{ documents: IssuedDocument[] }>('/api/documents');
}

export function signDocumentDraft(id: string, payload: { signature: string; approverId: string }) {
  return request<{ issued: IssuedDocument; workspace: WorkspaceSnapshot }>(
    `/api/documents/${encodeURIComponent(id)}/sign-draft`,
    { method: 'POST', body: JSON.stringify(payload) }
  );
}

export function approveDocument(id: string, payload: { signature: string; comment?: string }) {
  return request<{ issued: IssuedDocument; workspace: WorkspaceSnapshot }>(
    `/api/documents/${encodeURIComponent(id)}/approve`,
    { method: 'POST', body: JSON.stringify(payload) }
  );
}

export function rejectDocument(id: string, payload: { signature: string; comment: string }) {
  return request<{ issued: IssuedDocument; workspace: WorkspaceSnapshot }>(
    `/api/documents/${encodeURIComponent(id)}/reject`,
    { method: 'POST', body: JSON.stringify(payload) }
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

// ── P1 조직·임직원 관리 ──────────────────────────────────────────────
export function fetchDepartments() {
  return request<{ departments: Department[] }>('/api/departments');
}

export function createDepartment(payload: { name: string; parentId?: string | null }) {
  return request<{ department: Department }>('/api/departments', {
    method: 'POST', body: JSON.stringify(payload),
  });
}

export function updateDepartment(id: string, payload: { name?: string; parentId?: string | null }) {
  return request<{ department: Department }>(`/api/departments/${encodeURIComponent(id)}`, {
    method: 'PUT', body: JSON.stringify(payload),
  });
}

export function deleteDepartment(id: string) {
  return request<{ ok: boolean }>(`/api/departments/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ── P2 보안 체크리스트 ──────────────────────────────────────────────
export function fetchChecklistTemplates() {
  return request<{ templates: ChecklistTemplate[]; items: ChecklistTemplateItem[] }>('/api/checklists/templates');
}

// 템플릿·항목 관리(관리자 또는 위임받은 보안관리자)
export function createChecklistTemplate(payload: {
  name: string; category: string; description?: string;
}) {
  return request<{ template: ChecklistTemplate; items: ChecklistTemplateItem[] }>('/api/checklists/templates', {
    method: 'POST', body: JSON.stringify(payload),
  });
}

export function updateChecklistTemplate(id: string, payload: { enabled?: boolean; name?: string }) {
  return request<{ template: ChecklistTemplate }>(`/api/checklists/templates/${encodeURIComponent(id)}`, {
    method: 'PATCH', body: JSON.stringify(payload),
  });
}

export function deleteChecklistTemplate(id: string) {
  return request<{ ok: boolean }>(`/api/checklists/templates/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function createChecklistTemplateItem(templateId: string, payload: {
  title: string; description?: string; required?: boolean; defaultAssigneeRole?: string; dueDays?: number;
}) {
  return request<{ item: ChecklistTemplateItem }>(`/api/checklists/templates/${encodeURIComponent(templateId)}/items`, {
    method: 'POST', body: JSON.stringify(payload),
  });
}

export function updateChecklistTemplateItem(id: string, payload: {
  title?: string; description?: string; required?: boolean; defaultAssigneeRole?: string; dueDays?: number;
}) {
  return request<{ item: ChecklistTemplateItem }>(`/api/checklists/template-items/${encodeURIComponent(id)}`, {
    method: 'PATCH', body: JSON.stringify(payload),
  });
}

export function deleteChecklistTemplateItem(id: string) {
  return request<{ ok: boolean }>(`/api/checklists/template-items/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function createChecklistInstance(payload: { templateId: string; memberId: string; assignees?: Record<string, string> }) {
  return request<{ instance: ChecklistInstance; tasks: ChecklistTask[] }>('/api/checklists/instances', {
    method: 'POST', body: JSON.stringify(payload),
  });
}

export function fetchChecklistInstances(memberId?: string) {
  const query = memberId ? `?memberId=${encodeURIComponent(memberId)}` : '';
  return request<{ instances: ChecklistInstance[]; tasks: ChecklistTask[] }>(`/api/checklists/instances${query}`);
}

export function updateChecklistTask(id: string, payload: {
  status?: ChecklistTaskStatus; assigneeId?: string; dueDate?: string; evidenceNote?: string;
}) {
  return request<{ task: ChecklistTask }>(`/api/checklists/tasks/${encodeURIComponent(id)}`, {
    method: 'PATCH', body: JSON.stringify(payload),
  });
}

export function cancelChecklistInstance(id: string) {
  return request<{ instance: ChecklistInstance }>(`/api/checklists/instances/${encodeURIComponent(id)}/cancel`, {
    method: 'POST', body: JSON.stringify({}),
  });
}

// ── P3 신청·결재 ────────────────────────────────────────────────────
export function fetchApprovals() {
  return request<{
    requests: ApprovalRequest[];
    steps: Array<{ id: string; requestId: string; sequence: number; approverId: string; decision?: ApprovalDecision; comment?: string }>;
    events: Array<{ id: string; requestId: string; actorId: string; eventType: string; detail: string; createdAt: string }>;
  }>('/api/approvals');
}

export function createApproval(payload: {
  type: ApprovalType; title: string; reason: string; subjectMemberId?: string; subjectAssetId?: string; payload?: Record<string, unknown>;
}) {
  return request<{ request: ApprovalRequest }>('/api/approvals', {
    method: 'POST', body: JSON.stringify(payload),
  });
}

export function submitApproval(id: string) {
  return request<{ request: ApprovalRequest }>(`/api/approvals/${encodeURIComponent(id)}/submit`, {
    method: 'POST', body: JSON.stringify({}),
  });
}

export function decideApproval(id: string, decision: ApprovalDecision, comment: string) {
  return request<{ request: ApprovalRequest }>(`/api/approvals/${encodeURIComponent(id)}/decisions`, {
    method: 'POST', body: JSON.stringify({ decision, comment }),
  });
}

export function executeApproval(id: string, executionNote: string) {
  return request<{ request: ApprovalRequest }>(`/api/approvals/${encodeURIComponent(id)}/execute`, {
    method: 'POST', body: JSON.stringify({ executionNote }),
  });
}

export function cancelApproval(id: string) {
  return request<{ request: ApprovalRequest }>(`/api/approvals/${encodeURIComponent(id)}/cancel`, {
    method: 'POST', body: JSON.stringify({}),
  });
}

// ── P4 자산·계정 생명주기 ───────────────────────────────────────────
export function fetchAssetAssignments(assetId: string) {
  return request<{ assignments: Array<{
    id: string; assetId: string; memberId: string | null; action: AssetAssignmentAction;
    actorId: string; at: string; note?: string; approvalRequestId?: string;
  }> }>(`/api/assets/${encodeURIComponent(assetId)}/assignments`);
}

export function createAssetAssignment(assetId: string, payload: {
  action: AssetAssignmentAction; memberId?: string; note: string; approvalRequestId?: string;
}) {
  return request<{ assignment: unknown; asset: Asset }>(`/api/assets/${encodeURIComponent(assetId)}/assignments`, {
    method: 'POST', body: JSON.stringify(payload),
  });
}

export function fetchAccounts(memberId?: string) {
  const query = memberId ? `?memberId=${encodeURIComponent(memberId)}` : '';
  return request<{ accounts: EmployeeAccount[] }>(`/api/accounts${query}`);
}

export function createAccount(payload: {
  memberId: string; provider: string; username: string; privilege?: string; reviewDays?: number; note?: string;
}) {
  return request<{ account: EmployeeAccount }>('/api/accounts', {
    method: 'POST', body: JSON.stringify(payload),
  });
}

export function updateAccountStatus(id: string, status: AccountStatus, note?: string) {
  return request<{ account: EmployeeAccount }>(`/api/accounts/${encodeURIComponent(id)}`, {
    method: 'PATCH', body: JSON.stringify({ status, note }),
  });
}

export function reviewAccount(id: string, note: string, reviewDays?: number) {
  return request<{ account: EmployeeAccount }>(`/api/accounts/${encodeURIComponent(id)}/review`, {
    method: 'POST', body: JSON.stringify({ note, reviewDays }),
  });
}

// ── P5 보고·증적 ────────────────────────────────────────────────────
export interface SecurityOperationsReport {
  generatedAt: string;
  criteria: { from: string | null; to: string | null; dataAsOf: string };
  departmentSummary: Array<{ departmentId: string; name: string; memberCount: number; assets: number; activeAccounts: number }>;
  kpi: Record<string, number>;
  overdueChecklists: Array<{ id: string; title: string; status: string; dueDate?: string; assigneeId?: string }>;
  accountReviews: Array<{ id: string; provider: string; username: string; reviewDueAt?: string }>;
  pendingApprovalList: Array<{ id: string; type: ApprovalType; title: string; status: ApprovalStatus; requesterId: string }>;
}

export function fetchSecurityOperationsReport(from?: string, to?: string) {
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const query = params.toString() ? `?${params}` : '';
  return request<{ report: SecurityOperationsReport }>(`/api/reports/security-operations${query}`);
}

export function fetchEvidenceExport() {
  return request<{ payload: Record<string, unknown>; exportHash: string }>('/api/reports/evidence-export');
}
