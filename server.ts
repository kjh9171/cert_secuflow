import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import {
  clearLoginFailures,
  hashPassword,
  isLoginLocked,
  recordLoginFailure,
  toPublicMember,
  verifyPassword,
} from './server/auth.ts';
import {
  deleteDesignPartner,
  findAuthMemberById,
  listDesignPartners,
  updateAuthPassword,
  updateAuthPasswordsForMembers,
  upsertDesignPartner,
} from './server/repositories.ts';
import {
  createPlatformAdmin,
  deletePlatformAdmin,
  findPlatformAdminByEmail,
  findPlatformAdminById,
  incrementPlatformAdminTokenVersion,
  listPlatformAdmins,
  recordPlatformAdminLogin,
  seedPlatformAdminFromEnv,
  toPublicPlatformAdmin,
  updatePlatformAdmin,
} from './server/platform-admins.ts';
import type { PlatformAdminRecord, PlatformAdminRole } from './server/platform-admins.ts';
import { isPrismaEnabled } from './server/prismaClient.ts';
import { createAuthRouter } from './server/routes/auth-routes.ts';
import { createApprovalRouter } from './server/routes/approval-routes.ts';
import { createAssetAccountRouter } from './server/routes/asset-account-routes.ts';
import { createOffboardingRouter } from './server/routes/offboarding-routes.ts';
import { createVulnRiskRouter } from './server/routes/vuln-risk-routes.ts';
import { createTenantRouter } from './server/routes/tenant-routes.ts';
import { createChecklistRouter } from './server/routes/checklist-routes.ts';
import { createAdminCatalogRouter } from './server/routes/admin-catalog-routes.ts';
import { createOpsComplianceRouter } from './server/routes/ops-compliance-routes.ts';
import { createAiRouter } from './server/routes/ai-routes.ts';
import { createPlatformAdminRouter } from './server/routes/platform-admin-routes.ts';
import { createPartnerBusinessRouter } from './server/routes/partner-business-routes.ts';
import { createOrganizationRouter } from './server/routes/organization-routes.ts';
import { createAssetShadowItRouter } from './server/routes/asset-shadowit-routes.ts';
import { createReportRouter } from './server/routes/report-routes.ts';
import { createWorkspaceAdminRouter } from './server/routes/workspace-admin-routes.ts';
import { createDocumentRouter } from './server/routes/document-routes.ts';
import { sendForbidden } from './server/http.ts';
import { loadSessionSecret } from './server/session-secret.ts';
import { isMailerConfigured, sendPasswordResetEmail } from './server/mailer.ts';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import {
  appendAuditRow,
  buildWorkspaceSnapshot,
  calibrateBusinessPlanFromPartners,
  canPerform,
  createDocumentSnapshot,
  flushDatabaseSync,
  initializePersistence,
  loadDatabase,
  recalculateBusinessFinancials,
  saveDatabase,
  verifyAuditChain,
  ensureDepartment,
  getAllTenantStates,
  registerTenantState,
  activateTenant,
  hydrateTenantStates,
  persistTenantState,
  getTenantState,
  deleteTenantState,
} from './server/store.ts';
import {
  AiServiceError,
  runAiComplianceReview,
  runAiCopilot,
  runAiExecutiveReport,
  runAiPartnerCalibration,
  runAiTriageOps,
} from './server/ai.ts';
import type { PersistedDatabase } from './server/store.ts';
import { analyzeConfig, DiagnosticDomain } from './server/diagnostics.ts';
import { sendTelegramAlert } from './server/telegram.ts';
import { calculateAssetRisk, calculateSelfCheckStats } from './src/shared/risk.ts';
import type {
  AssetCategory,
  AssetStatus,
  CiaGrade,
  ApprovalDecision,
  ApprovalEvent,
  ApprovalRequest,
  ApprovalStep,
  ApprovalStatus,
  ApprovalType,
  AssetAssignment,
  AssetAssignmentAction,
  AccountStatus,
  ChecklistCategory,
  EmployeeAccount,
  ChecklistInstance,
  ChecklistTask,
  ChecklistTaskStatus,
  ChecklistTemplate,
  ChecklistTemplateItem,
  ComplianceLaw,
  ComplianceStatus,
  CoreSprintCheckItem,
  Department,
  DesignPartner,
  DocumentType,
  Member,
  MemberStatus,
  OffboardingTask,
  OffboardingTemplateItem,
  OpsCategory,
  OpsStage,
  PartnerPilotStage,
  PartnerSegment,
  PricingTierId,
  RbacRole,
  RiskTreatmentStrategy,
  ScanRule,
  ScanScriptLanguage,
  SelfCheckAnswer,
  SelfCheckQuestion,
  ShadowItCategory,
  ShadowItSource,
  SoAControl,
  SoaStatus,
  TaskType,
  VulnDomain,
  VulnStatus,
} from './src/shared/types.ts';

const PORT = Number(process.env.PORT || 3000);
const SESSION_SECRET = loadSessionSecret();

interface SessionPayload {
  memberId: string;
  iat: number;
  exp: number;
  // P0 (S2) 세션-테넌트 바인딩: 토큰을 발급한 테넌트를 명시해
  // 다른 활성 인스턴스(다른 고객)에서 재사용되는 것을 차단한다.
  tenantId?: string;
  // 서버 측 세션 폐기용 버전: 멤버의 tokenVersion과 다르면 즉시 무효 처리한다.
  tv?: number; // 발급 당시 멤버의 tokenVersion이다(없으면 0으로 본다)
}

interface AuthenticatedRequest extends Request {
  currentMember?: Member;
}

// jose(HS256 JWT) 서명 키. SESSION_SECRET 검증은 loadSessionSecret이 담당한다.
const SESSION_KEY = new TextEncoder().encode(SESSION_SECRET);
const SESSION_TTL = '12h';

async function signSessionToken(memberId: string, tenantId?: string, tokenVersion = 0): Promise<string> {
  return new SignJWT({
    tv: tokenVersion, // 현재 멤버의 세션 버전을 함께 봉인한다
    ...(tenantId ? { tenantId } : {}),
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(memberId)
    .setIssuedAt()
    .setExpirationTime(SESSION_TTL)
    .sign(SESSION_KEY);
}

// 배포 전(2-part HMAC) 토큰 호환 검증: 최대 12시간 뒤 자연 만료되므로
// 전환 기간에만 허용하고 신규 발급은 JWT로만 한다.
function verifyLegacySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const bufA = Buffer.from(sig, 'utf8');
  const bufB = Buffer.from(expectedSig, 'utf8');
  if (bufA.length !== bufB.length || !timingSafeEqual(bufA, bufB)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as SessionPayload;
    if (!parsed.memberId || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  // 레거시 2-part 토큰은 전환 기간에만 검증한다.
  if (token.split('.').length === 2) return verifyLegacySessionToken(token);
  try {
    const { payload } = await jwtVerify(token, SESSION_KEY, { algorithms: ['HS256'] });
    // 플랫폼 관리자 토큰은 이용자/테넌트 API에 사용할 수 없다(신뢰 경계 분리).
    if (payload.scope === 'platform-admin') return null;
    const memberId = typeof payload.sub === 'string' ? payload.sub : '';
    const exp = typeof payload.exp === 'number' ? payload.exp * 1000 : 0;
    if (!memberId || exp < Date.now()) return null;
    return {
      memberId,
      iat: typeof payload.iat === 'number' ? payload.iat * 1000 : 0,
      exp,
      tenantId: typeof payload.tenantId === 'string' ? payload.tenantId : undefined,
      tv: typeof payload.tv === 'number' ? payload.tv : 0,
    };
  } catch {
    return null;
  }
}

let db: PersistedDatabase = loadDatabase();

// P0 (S4) 멀티테넌트 영속 복원: 레지스트리에 등록된 고객 테넌트를 전용 파일에서
// 다시 로드해 재기동 시에도 데이터가 소실되지 않도록 한다.
hydrateTenantStates();

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      code: 'UNAUTHORIZED',
      message: '인증 세션이 필요합니다. 세션을 다시 초기화해 주세요.',
    });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const payload = await verifySessionToken(token);
  if (!payload) {
    res.status(401).json({
      code: 'INVALID_TOKEN',
      message: '세션 토큰이 유효하지 않거나 만료되었습니다.',
    });
    return;
  }
  // P0 (S2) 세션-테넌트 바인딩 검증:
  // - 토큰이 특정 테넌트에 발급된 경우, 활성 인스턴스가 아닌 해당 테넌트에서는 거부
  // - 레거시(테넌트 미표기) 토큰은 시드 인스턴스에서만 유효. 고객 인스턴스에서
  //   멤버 ID 우연 일치로 인증을 우회하는 것을 차단한다.
  if (payload.tenantId) {
    if (payload.tenantId !== db.tenant.id) {
      res.status(401).json({
        code: 'TENANT_MISMATCH',
        message: '이 세션은 다른 테넌트에서 발급되었습니다. 해당 테넌트로 로그인해 주세요.',
      });
      return;
    }
  } else if (db.tenant.id !== 'secuflow') {
    res.status(401).json({
      code: 'TENANT_MISMATCH',
      message: '세션이 활성 테넌트와 일치하지 않습니다. 다시 로그인해 주세요.',
    });
    return;
  }
  let member = db.members.find((m) => m.id === payload.memberId);
  // Prisma가 계정 원본인 경우(서버리스 재기동·가입 직후 메모리 미적재) DB 기준으로 세션을 검증한다.
  let effectiveStatus = member?.status;
  let effectiveTokenVersion = member?.tokenVersion ?? 0;
  let effectiveMustChangePassword = member?.mustChangePassword === true;
  if (isPrismaEnabled()) {
    const record = await findAuthMemberById(payload.memberId, db.tenant.id);
    if (record) {
      effectiveStatus = record.status as MemberStatus;
      effectiveTokenVersion = record.tokenVersion;
      effectiveMustChangePassword = record.mustChangePassword;
      if (!member) {
        // 메모리에 없는 Prisma 전용 계정도 인증을 통과할 수 있도록 최소 멤버 뷰를 만든다.
        member = {
          id: record.id,
          name: record.name,
          email: record.email,
          dept: record.dept,
          roleTitle: '임직원',
          rbacRole: record.rbacRole as RbacRole,
          status: record.status as MemberStatus,
          passwordHash: record.passwordHash,
          tokenVersion: record.tokenVersion,
          mustChangePassword: record.mustChangePassword,
        };
      }
    }
  }
  if (!member || effectiveStatus === '퇴직완료') {
    res.status(401).json({
      code: 'SESSION_REVOKED',
      message: '사용할 수 없는 계정입니다. 관리자에게 문의해 주세요.',
    });
    return;
  }
  // 로그아웃·비밀번호 재설정으로 올라간 tokenVersion보다 낮은 토큰은
  // 만료 전이라도 거부한다(무상태 토큰에 서버 측 폐기 기능을 부여한다).
  if ((payload.tv ?? 0) !== effectiveTokenVersion) {
    res.status(401).json({
      code: 'SESSION_REVOKED',
      message: '로그아웃되었거나 비밀번호가 변경된 세션입니다. 다시 로그인해 주세요.',
    });
    return;
  }
  // P0: 임시(초기·재설정) 비밀번호로 로그인한 사용자는 비밀번호를 바꾸기 전까지
  // 다른 데이터 접근을 차단한다. 워크스페이스 로드·비밀번호 변경·로그아웃만 예외로
  // 허용해 화면이 정상 뜨고 내설정 모달을 띄울 수 있게 한다.
  if (effectiveMustChangePassword) {
    const path = req.path;
    const allowed =
      path === '/api/auth/password' ||
      path === '/api/auth/logout' ||
      path === '/api/workspace';
    if (!allowed) {
      res.status(403).json({
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: '보안을 위해 먼저 내설정에서 비밀번호를 변경해야 합니다.',
      });
      return;
    }
  }
  req.currentMember = member;
  next();
}

interface PlatformAdminRequest extends Request {
  currentPlatformAdmin?: PlatformAdminRecord;
}

// 플랫폼 관리자 전용 토큰: scope 클레임으로 이용자 세션과 신뢰 경계를 분리한다.
async function signPlatformAdminToken(adminId: string, tokenVersion: number): Promise<string> {
  return new SignJWT({ scope: 'platform-admin', tv: tokenVersion })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(adminId)
    .setIssuedAt()
    .setExpirationTime(SESSION_TTL)
    .sign(SESSION_KEY);
}

async function verifyPlatformAdminToken(token: string): Promise<{ adminId: string; tv: number } | null> {
  try {
    const { payload } = await jwtVerify(token, SESSION_KEY, { algorithms: ['HS256'] });
    if (payload.scope !== 'platform-admin' || typeof payload.sub !== 'string') return null;
    return { adminId: payload.sub, tv: typeof payload.tv === 'number' ? payload.tv : 0 };
  } catch {
    return null;
  }
}

async function requirePlatformAdmin(
  req: PlatformAdminRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ code: 'UNAUTHORIZED', message: '플랫폼 관리자 인증이 필요합니다.' });
    return;
  }
  const payload = await verifyPlatformAdminToken(authHeader.slice('Bearer '.length).trim());
  if (!payload) {
    res.status(401).json({ code: 'INVALID_TOKEN', message: '관리자 세션이 유효하지 않거나 만료되었습니다.' });
    return;
  }
  let admin: PlatformAdminRecord | null;
  try {
    admin = await findPlatformAdminById(payload.adminId);
  } catch (err) {
    console.error('[SecuFlow] 플랫폼 관리자 조회 실패:', err);
    res.status(503).json({ code: 'ADMIN_STORE_UNAVAILABLE', message: '관리자 저장소에 접근할 수 없습니다.' });
    return;
  }
  if (!admin || admin.status !== 'ACTIVE') {
    res.status(401).json({ code: 'SESSION_REVOKED', message: '사용할 수 없는 관리자 계정입니다.' });
    return;
  }
  if ((payload.tv ?? 0) !== admin.tokenVersion) {
    res.status(401).json({ code: 'SESSION_REVOKED', message: '로그아웃되었거나 비밀번호가 변경된 세션입니다.' });
    return;
  }
  if (admin.mustChangePassword) {
    const allowed =
      req.path === '/api/platform-admin/password' ||
      req.path === '/api/platform-admin/logout' ||
      req.path === '/api/platform-admin/me';
    if (!allowed) {
      res.status(403).json({
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: '보안을 위해 먼저 관리자 비밀번호를 변경해야 합니다.',
      });
      return;
    }
  }
  req.currentPlatformAdmin = admin;
  next();
}



// Express 앱 생성만 담당: Vercel 서버리스 함수와 로컬 서버가 동일한 라우트를 공유한다
export async function createApiApp() {
  // 최초 OWNER 등록 코드가 설정됐지만 32자 미만이면 검증을 통과할 수 없으므로 즉시 경고한다.
  const ownerBootstrap = process.env.OWNER_BOOTSTRAP_TOKEN ?? '';
  if (ownerBootstrap && ownerBootstrap.length < 32) {
    console.warn('[SecuFlow] OWNER_BOOTSTRAP_TOKEN이 32자 미만이라 최초 OWNER 등록 코드로 사용할 수 없습니다.');
  }
  // 운영(Vercel)에서 DATABASE_URL도 명시적 데이터 디렉터리도 없으면 /tmp 휘발 저장으로
  // 데이터가 사라지므로, 조용히 기동하지 않고 즉시 실패시킨다.
  if ((process.env.VERCEL || process.env.NODE_ENV === 'production') && !process.env.DATABASE_URL && !process.env.SECUFLOW_DATA_DIR) {
    throw new Error('DATABASE_URL이 필요합니다. 운영에서는 휘발성 저장을 허용하지 않습니다.');
  }
  // 서버리스 콜드스타트마다 원격 KV 상태를 먼저 복원한 뒤 라우트를 등록한다
  await initializePersistence(db);
  // 플랫폼 관리자 저장소: 비어 있으면 환경변수로 최초 SUPER_ADMIN을 1회 생성한다.
  // DB 일시 장애로 시드가 실패해도 앱 전체 기동을 막지 않는다(다음 기동 시 재시도).
  try {
    await seedPlatformAdminFromEnv();
  } catch (err) {
    console.warn('[SecuFlow] 플랫폼 관리자 시드 실패:', err);
  }
  // 운영사 CRM: Prisma 원장에 설계 파트너가 있으면 메모리 스냅샷을 DB 기준으로 복원한다.
  if (isPrismaEnabled()) {
    try {
      const persistedPartners = await listDesignPartners();
      if (persistedPartners.length > 0) db.designPartners = persistedPartners;
    } catch (err) {
      console.warn('[SecuFlow] 설계 파트너 복원 실패:', err);
    }
  }
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // 공개 가입 IP별 고정 창 카운터(인스턴스 단위). 서버리스에서는 인스턴스마다 따로
  // 세므로 완전한 차단이 아닌 완화책이며, 핵심 통제는 공개 가입 기본 차단이다.
  const signupHits = new Map<string, { count: number; start: number }>();
  function signupRateLimited(req: Request): boolean {
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? 'unknown').split(',')[0].trim();
    const now = Date.now();
    const rec = signupHits.get(ip);
    if (!rec || now - rec.start > 3_600_000) {
      signupHits.set(ip, { count: 1, start: now });
      return false;
    }
    rec.count += 1;
    return rec.count > 5; // 한 IP당 1시간에 5회까지 허용
  }

  // Express 4는 async 핸들러의 Promise rejection을 자동 전달하지 않으므로
  // 인증 API는 오류를 표준 JSON 응답으로 변환한다.
  const authRoute = (handler: (req: Request, res: Response) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction): void => {
      void handler(req, res).catch((err: unknown) => {
        console.error('[SecuFlow] 인증 API 처리 실패:', err);
        if (!res.headersSent) {
          const bootstrapConflict = err instanceof Error && err.message === 'OWNER_BOOTSTRAP_ALREADY_CLAIMED';
          res.status(bootstrapConflict ? 409 : 503).json({
            code: bootstrapConflict ? 'OWNER_BOOTSTRAP_ALREADY_CLAIMED' : 'AUTH_SERVICE_UNAVAILABLE',
            message: bootstrapConflict
              ? '최초 관리자 등록이 이미 완료되었습니다. 관리자에게 계정 발급을 요청해 주세요.'
              : '인증 서비스를 일시적으로 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.',
          });
        } else {
          next(err);
        }
      });
    };

  const safeRequireAuth = (req: Request, res: Response, next: NextFunction): void => {
    void requireAuth(req as AuthenticatedRequest, res, next).catch((err: unknown) => {
      console.error('[SecuFlow] 인증 세션 확인 실패:', err);
      if (!res.headersSent) {
        res.status(503).json({
          code: 'AUTH_SERVICE_UNAVAILABLE',
          message: '인증 상태를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.',
        });
      } else {
        next(err);
      }
    });
  };

  // 응답을 보내기 전에 상태 커밋을 끝내고, 실패하면 성공으로 응답하지 않는다
  app.use((_req: Request, res: Response, next: NextFunction) => {
    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      flushDatabaseSync()
        .then(() => originalJson(body))
        .catch(async (err: unknown) => {
          // DATABASE_URL이 없는 로컬에서는 state-sync 모듈 자체가 없으므로 충돌 여부만 동적 확인
          let conflict = false;
          try {
            const { StateConflictError } = await import('./server/state-sync.ts');
            conflict = err instanceof StateConflictError;
          } catch {
            conflict = false;
          }
          res.status(conflict ? 409 : 500);
          originalJson({
            code: conflict ? 'STATE_CONFLICT' : 'STATE_WRITE_FAILED',
            message: err instanceof Error ? err.message : '상태 저장에 실패했습니다.',
          });
        });
      return res;
    }) as typeof res.json;
    next();
  });

  // AI 엔드포인트 호출 남용 방지(인스턴스 단위 고정 창 레이트리밋)
  const aiHits = new Map<string, { count: number; start: number }>();
  app.use('/api/ai', (req: Request, res: Response, next: NextFunction) => {
    // 토큰의 memberId를 key로 사용(검증은 라우트의 requireAuth가 수행)
    const auth = req.headers.authorization ?? '';
    // JWT(3-part)는 payload가 두 번째 세그먼트이고 sub에 memberId가 있다.
    // 레거시(2-part) 토큰은 첫 세그먼트의 memberId를 사용한다(전환 기간 호환).
    const parts = auth.startsWith('Bearer ') ? auth.slice(7).split('.') : [];
    const encoded = parts.length === 3 ? parts[1] : parts[0] ?? '';
    let tokenMember = 'anonymous';
    try {
      if (encoded) {
        const claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as { sub?: string; memberId?: string };
        tokenMember = claims.sub ?? claims.memberId ?? tokenMember;
      }
    } catch {
      tokenMember = 'anonymous';
    }
    const key = tokenMember;
    const now = Date.now();
    const rec = aiHits.get(key);
    if (!rec || now - rec.start > 60_000) aiHits.set(key, { count: 1, start: now });
    else if (++rec.count > 20) {
      res.status(429).json({ code: 'RATE_LIMITED', message: 'AI 요청 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.' });
      return;
    }
    next();
  });

  // ── 이용자 인증 API ──
  // 로그인·로그아웃·비밀번호 변경/재설정·계정 찾기·가입을 인증 도메인 라우터로 분리했다.
  // 경로는 기존과 동일하게 전체 경로('/api/auth/...')를 유지해 requireAuth의
  // 강제 비밀번호 변경 허용 경로 판정(req.path)이 바뀌지 않도록 한다.
  app.use(
    createAuthRouter({
      db,
      authRoute,
      safeRequireAuth,
      signSessionToken,
      signupRateLimited,
    })
  );

  // ── 플랫폼 관리자 콘솔 ──
  // 이용자(User/OrgMember)와 분리된 PlatformAdmin 저장소만 사용한다(신뢰 경계 분리).
  // 접근 통제(방어 심층): PLATFORM_ADMIN_ALLOWED_IPS가 설정되면 해당 IP(접두어 매칭 가능)에서만
  // 관리자 API를 허용하고, 그 외에는 존재 자체를 숨긴다(404). 미설정 시 기존과 동일하게 허용한다.
  app.use('/api/platform-admin', (req: Request, res: Response, next: NextFunction) => {
    const allowed = (process.env.PLATFORM_ADMIN_ALLOWED_IPS ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (allowed.length === 0) {
      next();
      return;
    }
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '')
      .split(',')[0]
      .trim();
    const permitted = allowed.some(
      (entry) => ip === entry || (entry.endsWith('.') && ip.startsWith(entry))
    );
    if (permitted) {
      next();
      return;
    }
    console.warn(`[SecuFlow] 플랫폼 관리자 접근 거부: ${ip}`);
    res.status(404).json({ code: 'NOT_FOUND', message: 'Not found' });
  });
  app.use(
    createPlatformAdminRouter({
      requirePlatformAdmin,
      signPlatformAdminToken,
    })
  );

  // ── 조직 · 멤버 · 부서 ──
  app.use(createOrganizationRouter({ db, safeRequireAuth }));

  // ── 보안점검 · 체크리스트 ──
  app.use(createChecklistRouter({ db, safeRequireAuth }));

  // ── 공통 신청·결재 엔진 ──
  app.use(createApprovalRouter({ db, safeRequireAuth }));

  // ── 자산 배정 · 임직원 계정 생명주기 ──
  app.use(createAssetAccountRouter({ db, safeRequireAuth }));

  // 멤버 삭제(관리자: MEMBER_WRITE) — 조직 · 멤버 허브에서 자원 연결 해제

  // ── 자산 · 섀도우 IT ──
  app.use(createAssetShadowItRouter({ db, safeRequireAuth }));

  // ── 퇴직 · 오프보딩 ──
  app.use(createOffboardingRouter({ db, safeRequireAuth }));

  // ── 취약점 · 위험 · SoA ──
  app.use(createVulnRiskRouter({ db, safeRequireAuth }));

  // ── 멀티테넌트: 고객 관리 API ──────────────────────────────────────
  app.use(
    createTenantRouter({
      db,
      safeRequireAuth,
      // 활성 테넌트 전환 시 모듈 레벨 db 참조를 새 인스턴스로 교체한다.
      setActiveDb: (next) => {
        db = next;
      },
    })
  );

  // ── 자가진단 · 스캔규칙 · 설정 카탈로그 ──
  app.use(createAdminCatalogRouter({ db, safeRequireAuth }));

  // Period Statistics Target & Review Management

  // Operational Reports (Upload -> Observe -> Organize -> Report)
  // ── 운영현황 · 컴플라이언스 ──
  app.use(createOpsComplianceRouter({ db, safeRequireAuth }));

  // Server-Side AI Native Proxy Routes (Gemini 4 Hydrogen)
  app.use(createAiRouter({ db, safeRequireAuth }));

  // Appendix 3: MVP A5~A7 Core Verification, Design Partners (5+), and C5/C9 Business Calibration

  // ── 설계 파트너 · 비즈니스 ──
  app.use(createPartnerBusinessRouter({ db, safeRequireAuth }));


  // ── P5 (보고 및 증적) ──
  app.use(createReportRouter({ db, safeRequireAuth }));

  // ── 공식 문서 발행·전자서명 ──
  app.use(createDocumentRouter({ db, safeRequireAuth }));

  // ── 워크스페이스 관리·검증 (통계·스프린트 검증·문서 발급·진단·테넌트 설정) ──
  app.use(createWorkspaceAdminRouter({ db, safeRequireAuth }));

  return app;
}

async function startServer() {
  const app = await createApiApp();

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    // Vite는 개발 모드에서만 필요하므로 동적 import로 서버리스 번들에서 제외
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    app.use('*', async (req: Request, res: Response, next: NextFunction) => {
      if (req.originalUrl.startsWith('/api')) {
        next();
        return;
      }
      try {
        const indexHtml = fs.readFileSync(
          path.resolve(process.cwd(), 'index.html'),
          'utf8'
        );
        const transformed = await vite.transformIndexHtml(req.originalUrl, indexHtml);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SecuFlow server running on http://0.0.0.0:${PORT}`);
  });
}

// Vercel 서버리스 환경에서는 import 시점에 포트를 열지 않는다
if (!process.env.VERCEL) {
  startServer();
}
