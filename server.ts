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
  consumePasswordResetToken,
  countAuthMembers,
  createAuthMember,
  createPasswordResetToken,
  deleteDesignPartner,
  findAuthMemberByEmail,
  findAuthMemberById,
  incrementAuthTokenVersion,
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

function requireSuperAdmin(req: PlatformAdminRequest, res: Response): boolean {
  if (req.currentPlatformAdmin?.role !== 'SUPER_ADMIN') {
    res.status(403).json({ code: 'FORBIDDEN', message: 'SUPER_ADMIN 권한이 필요합니다.' });
    return false;
  }
  return true;
}

function sendForbidden(res: Response, requiredDescription: string): void {
  res.status(403).json({
    code: 'FORBIDDEN',
    message: `현재 권한에서는 수행할 수 없는 작업입니다 (${requiredDescription}).`,
  });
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

  // 비밀번호 로그인: 이메일+비밀번호를 검증한 뒤에만 토큰을 발급한다
  app.post('/api/auth/session', authRoute(async (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      res.status(400).json({ code: 'INVALID_CREDENTIALS', message: '이메일과 비밀번호를 입력해 주세요.' });
      return;
    }
    if (await isLoginLocked(email)) {
      res.status(429).json({ code: 'LOGIN_LOCKED', message: '로그인 실패가 누적되어 15분간 잠겼습니다.' });
      return;
    }
    // ── PostgreSQL(Prisma) 영속 저장 경로: DATABASE_URL이 설정된 경우 실DB를 사용한다 ──
    if (isPrismaEnabled()) {
      const found = await findAuthMemberByEmail(email, db.tenant.id);
      // Prisma에 계정이 있으면 그 결과만 신뢰한다(비밀번호 불일치 시 JSON으로 우회하지 않음).
      if (found) {
        if (found.passwordHash && verifyPassword(password, found.passwordHash)) {
          await clearLoginFailures(email);
          const member: Member = {
            id: found.id,
            name: found.name,
            email: found.email,
            dept: found.dept,
            roleTitle: '임직원',
            rbacRole: found.rbacRole as RbacRole,
            status: found.status as MemberStatus,
            passwordHash: found.passwordHash,
            // 세션 폐기 카운터·임시 비밀번호 플래그를 응답과 토큰에 그대로 반영한다.
            tokenVersion: found.tokenVersion,
            mustChangePassword: found.mustChangePassword,
          };
          res.json({
            token: await signSessionToken(member.id, db.tenant.id, found.tokenVersion),
            member: toPublicMember(member),
          });
          return;
        }
        await recordLoginFailure(email);
        res.status(401).json({ code: 'INVALID_CREDENTIALS', message: '이메일 또는 비밀번호가 올바르지 않습니다.' });
        return;
      }
      // Prisma에 없는 기존 계정은 워크스페이스(JSON) 저장소로 폴백한다(마이그레이션 전환 기간).
    }
    const member = db.members.find((m) => m.email.toLowerCase() === email);
    if (!member || member.status === '퇴직완료' || !verifyPassword(password, member.passwordHash)) {
      await recordLoginFailure(email);
      // 계정 존재 여부와 비활성 상태를 숨기기 위해 항상 같은 메시지를 반환
      res.status(401).json({ code: 'INVALID_CREDENTIALS', message: '이메일 또는 비밀번호가 올바르지 않습니다.' });
      return;
    }
    await clearLoginFailures(email);
    res.json({ token: await signSessionToken(member.id, db.tenant.id, member.tokenVersion ?? 0), member: toPublicMember(member) });
  }));
  // 로그아웃: 멤버의 tokenVersion을 올려 이미 발급된 모든 토큰을 서버에서 즉시 폐기한다.
  app.post('/api/auth/logout', safeRequireAuth, authRoute(async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!; // requireAuth가 검증한 현재 멤버다
    // Prisma 경로: DB의 tokenVersion도 올려 다른 인스턴스에서 재사용되는 것을 막는다.
    // 폐기 저장에 실패하면 성공으로 응답하지 않는다(세션이 살아남는 것을 방지).
    if (isPrismaEnabled()) {
      try {
        await incrementAuthTokenVersion(actor.id);
      } catch (err) {
        console.error('[SecuFlow] 로그아웃 세션 폐기 저장 실패:', err);
        res.status(503).json({
          code: 'STATE_WRITE_FAILED',
          message: '세션 폐기를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
        });
        return;
      }
    }
    actor.tokenVersion = (actor.tokenVersion ?? 0) + 1; // 다른 기기의 세션까지 함께 무효화한다
    saveDatabase(db); // 변경된 버전을 영속 저장한다
    res.json({ ok: true }); // 클라이언트는 응답 후 로컬 토큰을 지운다
  }));
  // 개발 환경 전용 운영자 전환(프로덕션/Vercel에서는 비활성)
  app.post('/api/auth/impersonate', authRoute(async (req: Request, res: Response) => {
    if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
      res.status(404).json({ code: 'NOT_FOUND', message: '개발 환경에서만 사용할 수 있습니다.' });
      return;
    }
    const member = db.members.find((m) => m.id === req.body?.memberId);
    if (!member) {
      res.status(404).json({ code: 'MEMBER_NOT_FOUND', message: '멤버를 찾을 수 없습니다.' });
      return;
    }
    res.json({ token: await signSessionToken(member.id, db.tenant.id, member.tokenVersion ?? 0), member: toPublicMember(member) });
  }));
  // 본인 비밀번호 변경(실제 계정 대상 — 새 비밀번호는 12자 이상)
  app.post('/api/auth/password', safeRequireAuth, authRoute(async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    const oldPassword = typeof req.body?.oldPassword === 'string' ? req.body.oldPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (newPassword.length < 12) {
      res.status(400).json({ code: 'WEAK_PASSWORD', message: '새 비밀번호는 12자 이상이어야 합니다.' });
      return;
    }
    if (!verifyPassword(oldPassword, actor.passwordHash)) {
      res.status(401).json({ code: 'INVALID_PASSWORD', message: '현재 비밀번호가 일치하지 않습니다.' });
      return;
    }
    const passwordHash = hashPassword(newPassword);
    // Prisma 경로: DB 해시·플래그를 먼저 갱신해야 재기동 후에도 새 비밀번호가 유지된다.
    if (isPrismaEnabled()) {
      try {
        await updateAuthPassword(actor.id, passwordHash, { mustChangePassword: false });
      } catch (err) {
        console.error('[SecuFlow] 비밀번호 변경 저장 실패:', err);
        res.status(503).json({
          code: 'STATE_WRITE_FAILED',
          message: '비밀번호를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
        });
        return;
      }
    }
    actor.passwordHash = passwordHash;
    // 임시 비밀번호로 로그인한 경우: 변경 완료 시 강제 플래그를 해제한다.
    actor.mustChangePassword = false;
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '비밀번호변경', '본인 계정 비밀번호 변경');
    res.json({ ok: true });
  }));
  // 비밀번호 재설정 요청 (이메일로 토큰 발송 시뮬레이션)
  app.post('/api/auth/forgot-password', authRoute(async (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email) {
      res.status(400).json({ code: 'MISSING_EMAIL', message: '이메일을 입력해 주세요.' });
      return;
    }
    // 메모리 우선, 없으면 Prisma(서버리스 재기동 후 메모리 미적재) 계정을 조회한다.
    let account:
      | { email: string; name: string; dept: string; rbacRole: string; status: string }
      | undefined = db.members.find((m) => m.email.toLowerCase() === email);
    if (!account && isPrismaEnabled()) {
      const record = await findAuthMemberByEmail(email, db.tenant.id);
      if (record) {
        account = {
          email: record.email,
          name: record.name,
          dept: record.dept,
          rbacRole: record.rbacRole,
          status: record.status,
        };
      }
    }
    // 계정 존재 여부를 숨기기 위해 항상 성공 응답
    let devToken: string | undefined;
    let emailSent = false;
    if (account) {
      let token: string;
      if (isPrismaEnabled()) {
        // Prisma 경로: 해시된 1회용 토큰을 DB에 저장한다.
        token = await createPasswordResetToken(email);
      } else {
        const { generateResetToken, storeResetToken } = await import('./server/auth.ts');
        token = generateResetToken();
        await storeResetToken(token, email);
      }
      // 셀프서비스: 메일 발송이 설정되어 있으면 재설정 코드를 사용자에게 직접 보낸다.
      // P0 (S9) 민감정보 로그 노출 금지: 토큰 전체가 아니라 앞 6자만 마스킹해 남긴다.
      console.log(`[Password Reset] ${email} -> token: ${token.slice(0, 6)}… (마스킹)`);
      emailSent = await sendPasswordResetEmail(account.email, token);
      // 개발 전용: 프로덕션/Vercel에서는 토큰을 응답에 포함하지 않음
      if (!emailSent && !process.env.VERCEL && process.env.NODE_ENV !== 'production') {
        devToken = token;
      }
      // 메일 미설정 시 폴백: 관리자에게 텔레그램으로 계정 상세를 전달해 수동 처리한다.
      if (!emailSent) {
        await sendTelegramAlert(
          '🔐 [비밀번호 재설정 요청] SecuFlow\n' +
            `이메일: ${account.email}\n` +
            `성명: ${account.name} (${account.dept})\n` +
            `권한 등급: ${account.rbacRole}\n` +
            `계정 상태: ${account.status}\n\n` +
            '본인 확인 후 초기 비밀번호를 재설정해 사용자에게 전달하세요. 사용자가 로그인한 뒤 "내설정"에서 비밀번호 변경을 유도합니다.'
        );
      }
    }
    const body: { ok: boolean; message: string; token?: string } = {
      ok: true,
      // 계정 존재 여부와 무관하게 동일한 일반성 메시지를 반환한다(열거 공격 방지).
      message: isMailerConfigured()
        ? '가입된 이메일이라면 재설정 코드가 발송되었습니다. 메일함(스팸함 포함)을 확인해 주세요.'
        : '관리자에게 비밀번호 재설정 요청이 접수되었습니다. 관리자가 본인 확인 후 새(초기) 비밀번호를 전달해 드립니다.',
    };
    if (devToken) body.token = devToken;
    res.json(body);
  }));
  // 비밀번호 재설정 확인 (토큰으로 새 비밀번호 설정)
  app.post('/api/auth/reset-password', authRoute(async (req: Request, res: Response) => {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (!token || !newPassword) {
      res.status(400).json({ code: 'MISSING_FIELDS', message: '토큰과 새 비밀번호를 입력해 주세요.' });
      return;
    }
    if (newPassword.length < 12) {
      res.status(400).json({ code: 'WEAK_PASSWORD', message: '새 비밀번호는 12자 이상이어야 합니다.' });
      return;
    }
    // Prisma 토큰을 우선 소비하고, 전환 기간에는 레거시(Neon SQL) 토큰도 허용한다.
    let email: string | null = isPrismaEnabled() ? await consumePasswordResetToken(token) : null;
    if (!email) {
      const { consumeResetToken } = await import('./server/auth.ts');
      email = await consumeResetToken(token);
    }
    if (!email) {
      res.status(400).json({ code: 'INVALID_TOKEN', message: '유효하지 않거나 만료된 토큰입니다.' });
      return;
    }
    const passwordHash = hashPassword(newPassword);
    const member = db.members.find((m) => m.email.toLowerCase() === email);
    // Prisma 전용 계정(메모리 미적재): DB에서 직접 비밀번호를 갱신하고 세션을 폐기한다.
    if (!member && isPrismaEnabled()) {
      const record = await findAuthMemberByEmail(email, db.tenant.id);
      if (record) {
        try {
          await updateAuthPassword(record.id, passwordHash, {
            mustChangePassword: true,
            incrementTokenVersion: true,
          });
        } catch (err) {
          console.error('[SecuFlow] 비밀번호 재설정 저장 실패:', err);
          res.status(503).json({
            code: 'STATE_WRITE_FAILED',
            message: '비밀번호를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
          });
          return;
        }
        appendAuditRow(db, record.id, `${record.name} (${record.dept})`, '비밀번호재설정', '비밀번호 재설정 토큰으로 비밀번호 변경');
        res.json({ ok: true, message: '비밀번호가 재설정되었습니다. 로그인 후 내설정에서 한 번 더 변경해 주세요.' });
        return;
      }
    }
    if (!member) {
      res.status(404).json({ code: 'MEMBER_NOT_FOUND', message: '계정을 찾을 수 없습니다.' });
      return;
    }
    // Prisma 경로를 먼저 반영해, 실패 시 메모리만 바뀌는 부분 성공을 막는다.
    if (isPrismaEnabled()) {
      try {
        await updateAuthPassword(member.id, passwordHash, {
          mustChangePassword: true,
          incrementTokenVersion: true,
        });
      } catch (err) {
        console.error('[SecuFlow] 비밀번호 재설정 저장 실패:', err);
        res.status(503).json({
          code: 'STATE_WRITE_FAILED',
          message: '비밀번호를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
        });
        return;
      }
    }
    member.passwordHash = passwordHash;
    // 재설정 토큰으로 만든 비밀번호는 임시 자격증명 — 로그인 후 내설정에서 반드시 교체하게 한다.
    member.mustChangePassword = true;
    member.tokenVersion = (member.tokenVersion ?? 0) + 1; // 이전에 발급된 모든 세션을 폐기한다
    saveDatabase(db);
    appendAuditRow(db, member.id, `${member.name} (${member.dept})`, '비밀번호재설정', '비밀번호 재설정 토큰으로 비밀번호 변경');
    res.json({ ok: true, message: '비밀번호가 재설정되었습니다. 로그인 후 내설정에서 한 번 더 변경해 주세요.' });
  }));
  // 계정 찾기: 이메일로 가입된 계정이 있으면 관리자에게 텔레그램으로 상세 정보 전달.
  // 보안: 응답에 계정 상세(성명·부서·권한 등급 등)를 반환하지 않아, 미인증 사용자가
  // 이메일로 계정의 존재/정보를 열거(인포메이션 리크)할 수 없게 한다. 존재 여부에
  // 관계없이 동일한 일반성 응답을 반환한다(비밀번호 찾기 경로와 동일한 방식).
  app.post('/api/auth/find-account', authRoute(async (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email) {
      res.status(400).json({ code: 'MISSING_EMAIL', message: '이메일을 입력해 주세요.' });
      return;
    }
    // 메모리 우선, 없으면 Prisma 계정을 조회한다(서버리스 재기동 대응).
    let account:
      | { email: string; name: string; dept: string; rbacRole: string; status: string }
      | undefined = db.members.find((m) => m.email.toLowerCase() === email);
    if (!account && isPrismaEnabled()) {
      const record = await findAuthMemberByEmail(email, db.tenant.id);
      if (record) {
        account = {
          email: record.email,
          name: record.name,
          dept: record.dept,
          rbacRole: record.rbacRole,
          status: record.status,
        };
      }
    }
    if (account) {
      // 관리자 알림: 계정 상세를 텔레그램으로 전달해, 관리자가 본인 확인 후 정보를
      // 전달하거나 초기 비밀번호를 재설정하도록 한다. 미발송(미설정 등)해도
      // 요청 처리는 계속 성공한다(sendTelegramAlert은 노오프 설계).
      await sendTelegramAlert(
        '🔎 [계정 조회 요청] SecuFlow\n' +
          `이메일: ${account.email}\n` +
          `성명: ${account.name} (${account.dept})\n` +
          `권한 등급: ${account.rbacRole}\n` +
          `계정 상태: ${account.status}\n\n` +
          '본인 확인 후 계정 정보를 전달하거나, 초기 비밀번호를 재설정해 사용자에게 전달하세요.'
      );
    }
    res.json({
      ok: true,
      message: '관리자에게 계정 조회 요청이 접수되었습니다. 관리자가 본인 확인 후 계정 정보를 전달해 드립니다.',
    });
  }));
  // ── 이용자 가입: 플랫폼 관리자(OWNER)는 가입으로 만들어지지 않는다.
  //    관리자 계정은 분리된 플랫폼 관리자 콘솔(/api/platform-admin)에서만 관리한다.
  app.post('/api/auth/signup', authRoute(async (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const dept = typeof req.body?.dept === 'string' ? req.body.dept.trim() : '';
    if (!email || !password || !name) {
      res.status(400).json({ code: 'MISSING_FIELDS', message: '이메일, 비밀번호, 이름을 모두 입력해 주세요.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ code: 'INVALID_EMAIL', message: '올바른 이메일 형식이 아닙니다.' });
      return;
    }
    if (password.length < 12) {
      res.status(400).json({ code: 'WEAK_PASSWORD', message: '비밀번호는 12자 이상이어야 합니다.' });
      return;
    }
    // 워크스페이스 최초 계정(부트스트랩)만 예외로 허용하고 OWNER를 부여한다.
    // 이후 가입은 공개 가입이 허용된 경우 VIEWER로 생성된다
    // (요청이 어떤 역할을 보내도 관리자로 승격되지 않는다).
    // 기본 허용이며, ALLOW_PUBLIC_SIGNUP=false 로 언제든 차단할 수 있다.
    const isFirstMember = db.members.length === 0 && (await countAuthMembers(db.tenant.id)) === 0;
    const finalRole: RbacRole = isFirstMember ? 'OWNER' : 'VIEWER';
    if (isFirstMember) {
      const configuredToken = process.env.OWNER_BOOTSTRAP_TOKEN ?? '';
      const suppliedToken = typeof req.body?.bootstrapToken === 'string' ? req.body.bootstrapToken : '';
      const configuredBytes = Buffer.from(configuredToken, 'utf8');
      const suppliedBytes = Buffer.from(suppliedToken, 'utf8');
      const tokenIsValid =
        configuredBytes.length >= 32 &&
        configuredBytes.length === suppliedBytes.length &&
        timingSafeEqual(configuredBytes, suppliedBytes);
      if (!tokenIsValid) {
        res.status(403).json({
          code: 'OWNER_BOOTSTRAP_REQUIRED',
          message: '최초 관리자 등록 코드가 필요합니다. 서비스 운영자에게 발급을 요청해 주세요.',
        });
        return;
      }
    }
    if (!isFirstMember && process.env.ALLOW_PUBLIC_SIGNUP === 'false') {
      res.status(403).json({
        code: 'SIGNUP_DISABLED',
        message: '공개 가입은 지원하지 않습니다. 소속 조직의 관리자에게 계정 발급을 요청해 주세요.',
      });
      return;
    }
    // 반복 가입(특히 최초 관리자 선점 시도)을 같은 IP 기준 1시간 5회로 제한한다.
    if (signupRateLimited(req)) {
      res.status(429).json({ code: 'RATE_LIMITED', message: '가입 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
      return;
    }

    if (db.members.some((m) => m.email.toLowerCase() === email.toLowerCase())) {
      res.status(409).json({ code: 'DUPLICATE_EMAIL', message: '이미 등록된 이메일 주소입니다.' });
      return;
    }

    // ── PostgreSQL(Prisma) 영속 저장 경로: DATABASE_URL이 설정된 경우 실DB를 사용한다 ──
    if (isPrismaEnabled()) {
      const existingPrisma = await findAuthMemberByEmail(email); // 전역 중복 확인(User.email unique)
      if (existingPrisma) {
        res.status(409).json({ code: 'DUPLICATE_EMAIL', message: '이미 등록된 이메일 주소입니다.' });
        return;
      }
      const orgName = (typeof req.body?.orgName === 'string' && req.body.orgName.trim()) || email.split('@')[0];
      const createdPrisma = await createAuthMember({
        email,
        password,
        name,
        dept: dept || '일반',
        orgName,
        rbacRole: finalRole,
        tenantId: db.tenant.id,
        requireFirstOwner: isFirstMember,
      });
      const createdMember: Member = {
        id: createdPrisma.id,
        name: createdPrisma.name,
        email: createdPrisma.email,
        dept: createdPrisma.dept,
        roleTitle: '임직원',
        rbacRole: createdPrisma.rbacRole as RbacRole,
        status: createdPrisma.status as MemberStatus,
        passwordHash: createdPrisma.passwordHash,
      };
      res.status(201).json({ token: await signSessionToken(createdMember.id, db.tenant.id, 0), member: toPublicMember(createdMember) });
      return;
    }

    const nextNum = String(db.members.length + 1).padStart(2, '0');
    const newMember: Member = {
      id: `MEM-${nextNum}`,
      name,
      email,
      dept: dept || '일반',
      roleTitle: '임직원',
      rbacRole: finalRole,
      status: '재직중',
      passwordHash: hashPassword(password),
    };
    db.members.push(newMember);
    // P1: 공개 가입 시 입력 부서를 조직도에 자동 연결(기존 문자열 데이터 보존)
    ensureDepartment(db, newMember.dept);
    appendAuditRow(
      db,
      newMember.id,
      `${newMember.name} (${newMember.dept})`,
      '자기회원가입',
      `신규 임직원 ${newMember.name}(${newMember.dept}) 가입 — 권한 등급 [${finalRole}]`
    );
    saveDatabase(db);
    res.status(201).json({ token: await signSessionToken(newMember.id, db.tenant.id, newMember.tokenVersion ?? 0), member: toPublicMember(newMember) });
  }));
  // ── 플랫폼 관리자 콘솔 ──
  // 이용자(User/OrgMember)와 분리된 PlatformAdmin 저장소만 사용한다(신뢰 경계 분리).
  const adminRoute =
    (handler: (req: PlatformAdminRequest, res: Response) => Promise<void>) =>
    (req: Request, res: Response): void => {
      void handler(req as PlatformAdminRequest, res).catch((err: unknown) => {
        console.error('[SecuFlow] platform-admin 처리 실패:', err);
        if (!res.headersSent) {
          res.status(500).json({
            code: 'PLATFORM_ADMIN_ERROR',
            message: '관리자 저장소 처리 중 오류가 발생했습니다.',
          });
        }
      });
    };

  app.post(
    '/api/platform-admin/session',
    adminRoute(async (req, res) => {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!email || !password) {
        res.status(400).json({ code: 'INVALID_CREDENTIALS', message: '이메일과 비밀번호를 입력해 주세요.' });
        return;
      }
      const lockKey = `platform-admin:${email}`;
      if (await isLoginLocked(lockKey)) {
        res.status(429).json({ code: 'LOGIN_LOCKED', message: '로그인 실패가 누적되어 15분간 잠겼습니다.' });
        return;
      }
      const admin = await findPlatformAdminByEmail(email);
      if (!admin || admin.status !== 'ACTIVE' || !verifyPassword(password, admin.passwordHash)) {
        await recordLoginFailure(lockKey);
        res.status(401).json({
          code: 'INVALID_CREDENTIALS',
          message: '이메일 또는 비밀번호가 올바르지 않습니다.',
        });
        return;
      }
      await clearLoginFailures(lockKey);
      await recordPlatformAdminLogin(admin.id);
      res.json({
        token: await signPlatformAdminToken(admin.id, admin.tokenVersion),
        admin: toPublicPlatformAdmin(admin),
      });
    })
  );

  app.post(
    '/api/platform-admin/logout',
    requirePlatformAdmin,
    adminRoute(async (req, res) => {
      const admin = req.currentPlatformAdmin!;
      await incrementPlatformAdminTokenVersion(admin.id);
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/platform-admin/me',
    requirePlatformAdmin,
    adminRoute(async (req, res) => {
      res.json({ admin: toPublicPlatformAdmin(req.currentPlatformAdmin!) });
    })
  );

  // 본인 비밀번호 변경: 변경 시 tokenVersion이 올라가 현재 세션도 폐기된다.
  app.post(
    '/api/platform-admin/password',
    requirePlatformAdmin,
    adminRoute(async (req, res) => {
      const admin = req.currentPlatformAdmin!;
      const oldPassword = typeof req.body?.oldPassword === 'string' ? req.body.oldPassword : '';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      if (newPassword.length < 12) {
        res.status(400).json({ code: 'WEAK_PASSWORD', message: '새 비밀번호는 12자 이상이어야 합니다.' });
        return;
      }
      if (!verifyPassword(oldPassword, admin.passwordHash)) {
        res.status(401).json({ code: 'INVALID_PASSWORD', message: '현재 비밀번호가 일치하지 않습니다.' });
        return;
      }
      await updatePlatformAdmin(admin.id, { password: newPassword, mustChangePassword: false });
      res.json({ ok: true, message: '비밀번호가 변경되었습니다. 다시 로그인해 주세요.' });
    })
  );

  app.get(
    '/api/platform-admin/admins',
    requirePlatformAdmin,
    adminRoute(async (_req, res) => {
      const admins = await listPlatformAdmins();
      res.json({ admins: admins.map(toPublicPlatformAdmin) });
    })
  );

  app.post(
    '/api/platform-admin/admins',
    requirePlatformAdmin,
    adminRoute(async (req, res) => {
      if (!requireSuperAdmin(req, res)) return;
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const role = req.body?.role as PlatformAdminRole | undefined;
      if (!email || !name || !password) {
        res.status(400).json({ code: 'MISSING_FIELDS', message: '이메일, 이름, 비밀번호를 모두 입력해 주세요.' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ code: 'INVALID_EMAIL', message: '올바른 이메일 형식이 아닙니다.' });
        return;
      }
      if (password.length < 12) {
        res.status(400).json({ code: 'WEAK_PASSWORD', message: '비밀번호는 12자 이상이어야 합니다.' });
        return;
      }
      if (role !== undefined && role !== 'SUPER_ADMIN' && role !== 'ADMIN') {
        res.status(400).json({ code: 'INVALID_ROLE', message: '올바른 관리자 역할이 아닙니다.' });
        return;
      }
      let created;
      try {
        created = await createPlatformAdmin({
          email,
          name,
          password,
          role: role ?? 'ADMIN',
          mustChangePassword: true, // 초기 비밀번호는 본인이 변경하도록 강제한다.
        });
      } catch (err) {
        if (err instanceof Error && err.message === 'DUPLICATE_EMAIL') {
          res.status(409).json({ code: 'DUPLICATE_EMAIL', message: '이미 등록된 관리자 이메일입니다.' });
          return;
        }
        throw err;
      }
      res.status(201).json({ admin: toPublicPlatformAdmin(created) });
    })
  );

  app.patch(
    '/api/platform-admin/admins/:id',
    requirePlatformAdmin,
    adminRoute(async (req, res) => {
      if (!requireSuperAdmin(req, res)) return;
      const actor = req.currentPlatformAdmin!;
      const target = await findPlatformAdminById(req.params.id);
      if (!target) {
        res.status(404).json({ code: 'ADMIN_NOT_FOUND', message: '관리자를 찾을 수 없습니다.' });
        return;
      }
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : undefined;
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : undefined;
      const role = req.body?.role as PlatformAdminRole | undefined;
      const status = req.body?.status as 'ACTIVE' | 'DISABLED' | undefined;
      const password = typeof req.body?.password === 'string' ? req.body.password : undefined;
      if (email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ code: 'INVALID_EMAIL', message: '올바른 이메일 형식이 아닙니다.' });
        return;
      }
      if (role !== undefined && role !== 'SUPER_ADMIN' && role !== 'ADMIN') {
        res.status(400).json({ code: 'INVALID_ROLE', message: '올바른 관리자 역할이 아닙니다.' });
        return;
      }
      if (status !== undefined && status !== 'ACTIVE' && status !== 'DISABLED') {
        res.status(400).json({ code: 'INVALID_STATUS', message: '올바른 관리자 상태가 아닙니다.' });
        return;
      }
      if (password !== undefined && password.length < 12) {
        res.status(400).json({ code: 'WEAK_PASSWORD', message: '비밀번호는 12자 이상이어야 합니다.' });
        return;
      }
      // 자기 자신의 권한·상태 변경 금지(자기승인 방지).
      if (target.id === actor.id && (role !== undefined || status !== undefined)) {
        res.status(403).json({
          code: 'SELF_CHANGE_BLOCKED',
          message: '본인 계정의 권한·상태는 변경할 수 없습니다.',
        });
        return;
      }
      // 마지막 활성 SUPER_ADMIN 보호: 강등·비활성화 시 관리 콘솔이 잠기는 것을 막는다.
      if (target.role === 'SUPER_ADMIN' && target.status === 'ACTIVE') {
        const admins = await listPlatformAdmins();
        const activeSupers = admins.filter((a) => a.role === 'SUPER_ADMIN' && a.status === 'ACTIVE');
        const losingSuper =
          (role !== undefined && role !== 'SUPER_ADMIN') ||
          (status !== undefined && status !== 'ACTIVE');
        if (losingSuper && activeSupers.length <= 1) {
          res.status(409).json({
            code: 'LAST_SUPER_ADMIN',
            message: '마지막 활성 SUPER_ADMIN은 강등하거나 비활성화할 수 없습니다.',
          });
          return;
        }
      }
      let updated;
      try {
        updated = await updatePlatformAdmin(target.id, {
          name,
          email,
          role,
          status,
          password,
          ...(password ? { mustChangePassword: true } : {}),
        });
      } catch (err) {
        if (err instanceof Error && err.message === 'DUPLICATE_EMAIL') {
          res.status(409).json({ code: 'DUPLICATE_EMAIL', message: '이미 등록된 관리자 이메일입니다.' });
          return;
        }
        throw err;
      }
      if (!updated) {
        res.status(404).json({ code: 'ADMIN_NOT_FOUND', message: '관리자를 찾을 수 없습니다.' });
        return;
      }
      res.json({ admin: toPublicPlatformAdmin(updated) });
    })
  );

  app.delete(
    '/api/platform-admin/admins/:id',
    requirePlatformAdmin,
    adminRoute(async (req, res) => {
      if (!requireSuperAdmin(req, res)) return;
      const actor = req.currentPlatformAdmin!;
      if (req.params.id === actor.id) {
        res.status(403).json({ code: 'SELF_DELETE_BLOCKED', message: '본인 계정은 삭제할 수 없습니다.' });
        return;
      }
      const target = await findPlatformAdminById(req.params.id);
      if (!target) {
        res.status(404).json({ code: 'ADMIN_NOT_FOUND', message: '관리자를 찾을 수 없습니다.' });
        return;
      }
      if (target.role === 'SUPER_ADMIN' && target.status === 'ACTIVE') {
        const admins = await listPlatformAdmins();
        if (admins.filter((a) => a.role === 'SUPER_ADMIN' && a.status === 'ACTIVE').length <= 1) {
          res.status(409).json({
            code: 'LAST_SUPER_ADMIN',
            message: '마지막 활성 SUPER_ADMIN은 삭제할 수 없습니다.',
          });
          return;
        }
      }
      const removed = await deletePlatformAdmin(target.id);
      if (!removed) {
        res.status(404).json({ code: 'ADMIN_NOT_FOUND', message: '관리자를 찾을 수 없습니다.' });
        return;
      }
      res.json({ ok: true });
    })
  );

  app.get('/api/workspace', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    // P0 (S7): 인증된 직원의 역할로 스냅샷을 만들어, 비OWNER는 재무·파트너 데이터가 마스킹된다.
    res.json(buildWorkspaceSnapshot(db, req.currentMember!.rbacRole));
  });

  // Members
  app.post('/api/members', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'MEMBER_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const dept = typeof req.body?.dept === 'string' ? req.body.dept.trim() : '';
    const roleTitle =
      typeof req.body?.roleTitle === 'string' ? req.body.roleTitle.trim() : '';
    const rbacRole = req.body?.rbacRole as RbacRole;
    const validRoles: RbacRole[] = [
      'OWNER',
      'SECURITY_ADMIN',
      'ASSET_OWNER',
      'VIEWER',
      'AUDITOR',
    ];

    if (!name || !email || !dept || !roleTitle || !validRoles.includes(rbacRole)) {
      res.status(400).json({
        code: 'INVALID_INPUT',
        message: '이름, 이메일, 부서, 직무, 권한 등급을 모두 올바르게 입력해 주세요.',
      });
      return;
    }

    if (db.members.some((m) => m.email.toLowerCase() === email.toLowerCase())) {
      res.status(409).json({
        code: 'DUPLICATE_EMAIL',
        message: '이미 등록된 이메일 주소입니다.',
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 12) {
      res.status(400).json({
        code: 'WEAK_PASSWORD',
        message: '초기 비밀번호는 12자 이상이어야 합니다.',
      });
      return;
    }

    // P1 (조직·임직원 관리): 조직도 연결. 명시적 departmentId는 실존해야 하고,
    // 없으면 부서명을 기준으로 엔티티를 자동 생성해 연결한다.
    const requestedDeptId = typeof req.body?.departmentId === 'string' ? req.body.departmentId.trim() : '';
    let targetDept: Department;
    if (requestedDeptId) {
      const found = db.departments.find((d) => d.id === requestedDeptId);
      if (!found) {
        res.status(400).json({ code: 'DEPARTMENT_NOT_FOUND', message: '존재하지 않는 부서입니다.' });
        return;
      }
      targetDept = found;
    } else {
      targetDept = ensureDepartment(db, dept);
    }

    const nextNum = String(db.members.length + 1).padStart(2, '0');
    const newMember: Member = {
      id: `MEM-${nextNum}`,
      name,
      email,
      dept,
      roleTitle,
      rbacRole,
      status: '재직중',
      // P1: 입사 이력(추가 전용)과 조직도 연결
      departmentId: targetDept.id,
      history: [{ kind: 'onboard', at: Date.now(), to: dept }],
      passwordHash: hashPassword(password),
    };

    db.members.push(newMember);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '멤버등록',
      `신규 임직원 ${newMember.name}(${newMember.dept}) 등록 — 권한 등급 [${newMember.rbacRole}]`
    );
    saveDatabase(db);
    res.status(201).json({ member: toPublicMember(newMember), workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  // 멤버 정보 수정(관리자: MEMBER_WRITE) — 권한 등급·연락처·초기 비밀번호 변경 가능
  app.put('/api/members/:id', safeRequireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'MEMBER_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }

    const target = db.members.find((m) => m.id === req.params.id);
    if (!target) {
      res.status(404).json({ code: 'MEMBER_NOT_FOUND', message: '멤버를 찾을 수 없습니다.' });
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const dept = typeof req.body?.dept === 'string' ? req.body.dept.trim() : '';
    const roleTitle = typeof req.body?.roleTitle === 'string' ? req.body.roleTitle.trim() : '';
    const rbacRole = req.body?.rbacRole as RbacRole;
    const validRoles: RbacRole[] = [
      'OWNER',
      'SECURITY_ADMIN',
      'ASSET_OWNER',
      'VIEWER',
      'AUDITOR',
    ];
    const status = typeof req.body?.status === 'string' ? req.body.status.trim() : '';

    if (!name || !email || !dept || !roleTitle || !validRoles.includes(rbacRole)) {
      res.status(400).json({
        code: 'INVALID_INPUT',
        message: '이름, 이메일, 부서, 직무, 권한 등급을 모두 올바르게 입력해 주세요.',
      });
      return;
    }
    if (status && !['재직중', '퇴직진행', '퇴직완료'].includes(status)) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '올바른 재직 상태가 아닙니다.' });
      return;
    }
    if (db.members.some((m) => m.id !== target.id && m.email.toLowerCase() === email.toLowerCase())) {
      res.status(409).json({
        code: 'DUPLICATE_EMAIL',
        message: '이미 등록된 이메일 주소입니다.',
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password) {
      if (password.length < 12) {
        res.status(400).json({
          code: 'WEAK_PASSWORD',
          message: '초기 비밀번호는 12자 이상이어야 합니다.',
        });
        return;
      }
      const passwordHash = hashPassword(password);
      // Prisma 경로: DB 계정에 먼저 반영하고, 실패하면 메모리도 바꾸지 않는다.
      if (isPrismaEnabled()) {
        try {
          await updateAuthPassword(target.id, passwordHash, {
            mustChangePassword: true,
            incrementTokenVersion: true,
          });
        } catch (err) {
          console.error('[SecuFlow] 관리자 비밀번호 재발급 저장 실패:', err);
          res.status(503).json({
            code: 'STATE_WRITE_FAILED',
            message: '비밀번호를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
          });
          return;
        }
      }
      target.passwordHash = passwordHash;
      // 관리자가 재발급한 비밀번호도 임시 자격증명이므로 변경을 강제한다.
      target.mustChangePassword = true;
      target.tokenVersion = (target.tokenVersion ?? 0) + 1; // 대상 계정의 기존 세션을 즉시 폐기한다
    }

    // P1 (임직원 이력): 수정 전 값을 먼저 확보(이벤트 기록용)
    const oldRole = target.rbacRole;
    const oldStatus: MemberStatus = target.status;
    if (!target.history) target.history = [];

    // P0 (S5) 자기승인 방지: 본인 계정의 권한 등급·재직 상태 변경은 차단한다.
    // (승인과 실제 권한/상태 변경 분리 — 요청자=대상자일 때 403)
    const roleChanged = rbacRole !== target.rbacRole;
    const statusChanged = Boolean(status) && (status as MemberStatus) !== target.status;
    if ((roleChanged || statusChanged) && actor.id === target.id) {
      res.status(403).json({
        code: 'SELF_APPROVAL_BLOCKED',
        message: '본인 계정의 권한·상태 변경은 불가합니다. 다른 관리자가 처리해 주세요.',
      });
      return;
    }

    // P1 (조직·임직원 관리): 부서 이동 감지. departmentId 지정 시 실존 부어야 하고,
    // 없으면 dept 문자열이 바뀌면 해당 이름 기준으로 부서를 생성·연결한다.
    const requestedDeptId = typeof req.body?.departmentId === 'string' ? req.body.departmentId.trim() : '';
    const oldDeptName = target.dept;
    let newDeptId: string | undefined;
    if (requestedDeptId) {
      const found = db.departments.find((d) => d.id === requestedDeptId);
      if (!found) {
        res.status(400).json({ code: 'DEPARTMENT_NOT_FOUND', message: '존재하지 않는 부서입니다.' });
        return;
      }
      newDeptId = found.id;
    } else if (dept !== target.dept) {
      newDeptId = ensureDepartment(db, dept).id;
    } else if (target.departmentId) {
      newDeptId = target.departmentId;
    }

    const transferred = Boolean(newDeptId && newDeptId !== target.departmentId);
    if (transferred) {
      const newDeptObj = db.departments.find((d) => d.id === newDeptId);
      if (!target.history) target.history = [];
      target.history.push({ kind: 'transfer', at: Date.now(), from: oldDeptName, to: newDeptObj?.name ?? dept });
    }

    target.name = name;
    target.email = email;
    target.dept = dept;
    target.roleTitle = roleTitle;
    target.rbacRole = rbacRole;
    if (status) target.status = status as Member['status'];

    // P1: 조직도 연결 갱신(이동 전후 어느 쪽이어야 실제 상태가 바뀜)
    if (newDeptId) target.departmentId = newDeptId;

    // P1: 권한·상태 변경 이력(추가 전용) — 이전 값은 수정 전에 확보해야 한다
    if (roleChanged) {
      target.history?.push({ kind: 'role_change', at: Date.now(), from: oldRole, to: rbacRole });
    }
    if (statusChanged) {
      target.history?.push({ kind: 'status_change', at: Date.now(), from: oldStatus, to: status as MemberStatus });
    }

    saveDatabase(db);
    if (transferred) {
      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '부서이동',
        `임직원 ${target.name} 부서 이동: ${oldDeptName} → ${target.dept}`
      );
    }
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '멤버수정',
      `임직원 ${target.name}(${target.dept}) 정보 수정 — 권한 등급 [${target.rbacRole}]`
    );
    res.json({ member: toPublicMember(target), workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  // P1 (조직·임직원 관리): 부서 CRUD — 조직도 관리(쓰기: MEMBER_WRITE=OWNER 전용)
  app.get('/api/departments', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    // 부서명은 민감정보가 아니므로 전 역할 조회 허용(인증만 필요)
    res.json({ departments: db.departments });
  });

  app.post('/api/departments', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'MEMBER_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const parentId = typeof req.body?.parentId === 'string' ? req.body.parentId.trim() : '';
    if (!name) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '부서명을 입력해 주세요.' });
      return;
    }
    if (db.departments.some((d) => d.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({ code: 'DUPLICATE_DEPARTMENT', message: '같은 이름의 부서가 이미 존재합니다.' });
      return;
    }
    if (parentId && !db.departments.some((d) => d.id === parentId)) {
      res.status(400).json({ code: 'DEPARTMENT_PARENT_NOT_FOUND', message: '상위 부서가 존재하지 않습니다.' });
      return;
    }
    const dept = ensureDepartment(db, name); // 중복 검사는 위에서 완료(신규 생성 경로)
    dept.parentId = parentId || null;
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '부서생성', `새 부서 "${name}" 생성`);
    res.status(201).json({ department: dept });
  });

  app.put('/api/departments/:id', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'MEMBER_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }
    const target = db.departments.find((d) => d.id === req.params.id);
    if (!target) {
      res.status(404).json({ code: 'DEPARTMENT_NOT_FOUND', message: '부서를 찾을 수 없습니다.' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const parentId = typeof req.body?.parentId === 'string' ? req.body.parentId.trim() : null;
    if (name && name.toLowerCase() !== target.name.toLowerCase() && db.departments.some((d) => d.id !== target.id && d.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({ code: 'DUPLICATE_DEPARTMENT', message: '같은 이름의 부서가 이미 존재합니다.' });
      return;
    }
    // 순환 참조(자기 자신을 상위 부서로 지정) 차단
    if (parentId && parentId === target.id) {
      res.status(400).json({ code: 'CIRCULAR_PARENT', message: '부서는 자기 자신을 상위 부서로 지정할 수 없습니다.' });
      return;
    }
    if (parentId && !db.departments.some((d) => d.id === parentId)) {
      res.status(400).json({ code: 'DEPARTMENT_PARENT_NOT_FOUND', message: '상위 부서가 존재하지 않습니다.' });
      return;
    }
    const changes: string[] = [];
    if (name) {
      changes.push(`이름 "${target.name}" → "${name}"`);
      target.name = name;
    }
    if (parentId !== undefined) {
      changes.push(`상위 부서 ${target.parentId ?? '(없음)'} → ${parentId ?? '(없음)'}`);
      target.parentId = parentId;
    }
    if (changes.length === 0) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '변경할 항목이 없습니다.' });
      return;
    }
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '부서수정', `부서 "${target.name}" 수정 — ${changes.join(', ')}`);
    res.json({ department: target });
  });

  app.delete('/api/departments/:id', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'MEMBER_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }
    const target = db.departments.find((d) => d.id === req.params.id);
    if (!target) {
      res.status(404).json({ code: 'DEPARTMENT_NOT_FOUND', message: '부서를 찾을 수 없습니다.' });
      return;
    }
    // 임직원 또는 자식 부서 연결이 있으면 삭제 불가(데이터 무결성 보호)
    if (db.members.some((m) => m.departmentId === target.id)) {
      res.status(409).json({ code: 'DEPARTMENT_IN_USE', message: '해당 부서에 배정된 임직원이 있어 삭제할 수 없습니다.' });
      return;
    }
    if (db.departments.some((d) => d.parentId === target.id)) {
      res.status(409).json({ code: 'DEPARTMENT_IN_USE', message: '해당 부서를 상위 부서로 참조하는 자식 부서가 있어 삭제할 수 없습니다.' });
      return;
    }
    db.departments = db.departments.filter((d) => d.id !== target.id);
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '부서삭제', `부서 "${target.name}" 삭제`);
    res.json({ ok: true });
  });

  // ── P2 (보안 체크리스트): 템플릿 → 인스턴스 → 태스크 ──────────────────
  // 목록은 인증된 전 역할이 조회 가능(담당자·기한 확인 목적)
  app.get('/api/checklists/templates', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ templates: db.checklistTemplates, items: db.checklistTemplateItems });
  });

  app.post('/api/checklists/templates', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }
    const category = req.body?.category as ChecklistCategory;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    if (!name || !['ONBOARD', 'TRANSFER', 'PERIODIC', 'OFFBOARD'].includes(category)) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '템플릿명과 유효한 분류가 필요합니다.' });
      return;
    }
    const template: ChecklistTemplate = {
      id: `TPL-${Date.now()}`, category, name, description, enabled: true,
    };
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const validRoles: RbacRole[] = ['OWNER', 'SECURITY_ADMIN', 'ASSET_OWNER', 'VIEWER', 'AUDITOR'];
    const newItems: ChecklistTemplateItem[] = [];
    for (const [idx, raw] of rawItems.entries()) {
      const title = typeof raw?.title === 'string' ? raw.title.trim() : '';
      if (!title) continue;
      const role = validRoles.includes(raw?.defaultAssigneeRole) ? raw.defaultAssigneeRole : 'SECURITY_ADMIN';
      const dueDays = Number(raw?.dueDays);
      newItems.push({
        id: `${template.id}-I${String(idx + 1).padStart(2, '0')}`,
        templateId: template.id,
        title,
        description: typeof raw?.description === 'string' ? raw.description.trim() : '',
        required: raw?.required !== false,
        defaultAssigneeRole: role,
        dueDays: Number.isFinite(dueDays) && dueDays >= 0 ? Math.min(dueDays, 365) : 7,
      });
    }
    db.checklistTemplates.push(template);
    db.checklistTemplateItems.push(...newItems);
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트템플릿생성',
      `템플릿 [${template.name}] 생성 — 항목 ${newItems.length}개`);
    res.status(201).json({ template, items: newItems });
  });

  app.patch('/api/checklists/templates/:id', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }
    const template = db.checklistTemplates.find((t) => t.id === req.params.id);
    if (!template) {
      res.status(404).json({ code: 'NOT_FOUND', message: '템플릿을 찾을 수 없습니다.' });
      return;
    }
    if (typeof req.body?.enabled === 'boolean') template.enabled = req.body.enabled;
    if (typeof req.body?.name === 'string' && req.body.name.trim()) template.name = req.body.name.trim();
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트템플릿수정',
      `템플릿 [${template.name}] 수정 — 활성 [${template.enabled}]`);
    res.json({ template });
  });

  app.get('/api/checklists/instances', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    const isPrivileged = canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE') || actor.rbacRole === 'AUDITOR';
    const memberId = typeof req.query.memberId === 'string' ? req.query.memberId : '';
    const instances = db.checklistInstances.filter((i) =>
      (isPrivileged || i.memberId === actor.id) && (!memberId || i.memberId === memberId)
    );
    const ids = new Set(instances.map((i) => i.id));
    res.json({ instances, tasks: db.checklistTasks.filter((t) => ids.has(t.instanceId)) });
  });

  app.post('/api/checklists/instances', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }
    const templateId = typeof req.body?.templateId === 'string' ? req.body.templateId : '';
    const memberId = typeof req.body?.memberId === 'string' ? req.body.memberId : '';
    const template = db.checklistTemplates.find((t) => t.id === templateId && t.enabled);
    if (!template) {
      res.status(404).json({ code: 'TEMPLATE_NOT_FOUND', message: '활성 템플릿을 찾을 수 없습니다.' });
      return;
    }
    if (!db.members.some((m) => m.id === memberId)) {
      res.status(404).json({ code: 'MEMBER_NOT_FOUND', message: '임직원을 찾을 수 없습니다.' });
      return;
    }
    const now = new Date();
    const dueBase = now.getTime();
    const instance: ChecklistInstance = {
      id: `CHK-${Date.now()}`,
      templateId,
      memberId,
      status: '진행중',
      createdBy: actor.id,
      createdAt: now.toISOString(),
    };
    const assignees: Record<string, string> = (req.body?.assignees && typeof req.body.assignees === 'object')
      ? req.body.assignees as Record<string, string> : {};
    const templateItems = db.checklistTemplateItems.filter((i) => i.templateId === templateId);
    const tasks: ChecklistTask[] = templateItems.map((item, idx) => {
      const assigneeId = assignees[item.id];
      return {
        id: `${instance.id}-T${String(idx + 1).padStart(2, '0')}`,
        instanceId: instance.id,
        templateItemId: item.id,
        title: item.title,
        status: '미착수',
        ...(assigneeId && db.members.some((m) => m.id === assigneeId) ? { assigneeId } : {}),
        dueDate: new Date(dueBase + item.dueDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      };
    });
    db.checklistInstances.push(instance);
    db.checklistTasks.push(...tasks);
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트생성',
      `임직원 [${memberId}]에 템플릿 [${template.name}] 실행건 생성 — 태스크 ${tasks.length}개`);
    res.status(201).json({ instance, tasks });
  });

  app.patch('/api/checklists/tasks/:id', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    const task = db.checklistTasks.find((t) => t.id === req.params.id);
    if (!task) {
      res.status(404).json({ code: 'NOT_FOUND', message: '체크리스트 항목을 찾을 수 없습니다.' });
      return;
    }
    const instance = db.checklistInstances.find((i) => i.id === task.instanceId)!;
    const privileged = canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE');
    // 담당자 본인 또는 관리자만 처리 가능
    if (!privileged && task.assigneeId !== actor.id) {
      sendForbidden(res, '담당자 본인 또는 관리자');
      return;
    }
    if (instance.status !== '진행중') {
      res.status(409).json({ code: 'INSTANCE_CLOSED', message: '이미 종료된 체크리스트입니다.' });
      return;
    }
    const status = req.body?.status as ChecklistTaskStatus;
    if (status && !['미착수', '진행중', '완료', '해당없음', '예외승인'].includes(status)) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '올바르지 않은 상태입니다.' });
      return;
    }
    if (typeof req.body?.assigneeId === 'string') {
      const assigneeId = req.body.assigneeId.trim();
      if (!db.members.some((m) => m.id === assigneeId)) {
        res.status(404).json({ code: 'MEMBER_NOT_FOUND', message: '담당자를 찾을 수 없습니다.' });
        return;
      }
      task.assigneeId = assigneeId;
    }
    if (typeof req.body?.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.dueDate)) {
      task.dueDate = req.body.dueDate;
    }
    if (typeof req.body?.evidenceNote === 'string') {
      task.evidenceNote = req.body.evidenceNote.trim().slice(0, 2000);
    }
    if (status) {
      // 증적 없는 완료·예외승인 차단(설계서 §3.3: 계정 차단은 검증 증적 근거로 완료)
      if ((status === '완료' || status === '예외승인') && !task.evidenceNote) {
        res.status(422).json({ code: 'EVIDENCE_REQUIRED', message: '완료·예외승인에는 증적 메모가 필요합니다.' });
        return;
      }
      const before = task.status;
      task.status = status;
      if (status === '완료' || status === '예외승인') {
        task.completedAt = new Date().toISOString();
        task.completedBy = actor.id;
      } else {
        task.completedAt = undefined;
        task.completedBy = undefined;
      }
      appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트항목처리',
        `항목 [${task.title}] 상태 ${before} → ${status}${task.evidenceNote ? ` — 증적: ${task.evidenceNote.slice(0, 80)}` : ''}`);
    } else if (req.body?.assigneeId !== undefined || req.body?.dueDate !== undefined) {
      appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트항목할당',
        `항목 [${task.title}] 담당자/기한 변경`);
    }
    if (db.checklistTasks.filter((t) => t.instanceId === instance.id && t.status === '완료').length
        === db.checklistTasks.filter((t) => t.instanceId === instance.id).length) {
      instance.status = '완료';
    }
    saveDatabase(db);
    res.json({ task });
  });

  app.post('/api/checklists/instances/:id/cancel', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }
    const instance = db.checklistInstances.find((i) => i.id === req.params.id);
    if (!instance) {
      res.status(404).json({ code: 'NOT_FOUND', message: '실행건을 찾을 수 없습니다.' });
      return;
    }
    instance.status = '취소';
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트취소',
      `실행건 [${instance.id}] 취소`);
    res.json({ instance });
  });

  // ── P3 (공통 신청·결재 엔진) ─────────────────────────────────────────
  const APPROVAL_TYPES: ApprovalType[] = [
    'ACCESS_GRANT', 'ASSET_ISSUE', 'ASSET_RETURN', 'PRIVILEGED_ACCESS',
    'SECURITY_EXCEPTION', 'DATA_EXPORT', 'OFFBOARD_EXCEPTION', 'RISK_ACCEPTANCE',
  ];
  function logApprovalEvent(requestId: string, actorId: string, eventType: string, detail: string): void {
    db.approvalEvents.push({
      id: `AE-${Date.now()}-${db.approvalEvents.length + 1}`,
      requestId, actorId, eventType, detail, createdAt: new Date().toISOString(),
    });
  }
  function defaultApproverFor(reqDoc: ApprovalRequest): string {
    // 결재선 기본: ASSET_OWNER=OWNER,特权=SECURITY_ADMIN, 그 외=OWNER
    const privileged = ['PRIVILEGED_ACCESS', 'SECURITY_EXCEPTION', 'DATA_EXPORT', 'RISK_ACCEPTANCE'];
    const role: RbacRole = privileged.includes(reqDoc.type) ? 'SECURITY_ADMIN' : 'OWNER';
    const candidate = db.members.find((m) => m.rbacRole === role && m.status === '재직중' && m.id !== reqDoc.requesterId);
    // 자기승인 방지: 신청자가 유일한 후보면 대체 결재자를 찾지 못함 → 오류(아래에서 422)
    return candidate?.id ?? '';
  }

  app.get('/api/approvals', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    const isPrivileged = canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE') || actor.rbacRole === 'AUDITOR';
    const all = db.approvalRequests;
    const visible = all.filter((r) => isPrivileged || r.requesterId === actor.id || r.subjectMemberId === actor.id
      || db.approvalSteps.some((s) => s.requestId === r.id && s.approverId === actor.id));
    res.json({
      requests: visible,
      steps: db.approvalSteps.filter((s) => visible.some((r) => r.id === s.requestId)),
      events: db.approvalEvents.filter((e) => visible.some((r) => r.id === e.requestId)),
    });
  });

  app.post('/api/approvals', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    const type = req.body?.type as ApprovalType;
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!APPROVAL_TYPES.includes(type) || !title || !reason) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '유형·제목·사유를 모두 입력해 주세요.' });
      return;
    }
    const subjectMemberId = typeof req.body?.subjectMemberId === 'string' ? req.body.subjectMemberId : actor.id;
    if (!db.members.some((m) => m.id === subjectMemberId)) {
      res.status(404).json({ code: 'MEMBER_NOT_FOUND', message: '대상 임직원을 찾을 수 없습니다.' });
      return;
    }
    const payload = (req.body?.payload && typeof req.body.payload === 'object' && !Array.isArray(req.body.payload))
      ? req.body.payload as Record<string, unknown> : {};
    const now = new Date().toISOString();
    const request: ApprovalRequest = {
      id: `APR-${Date.now()}`,
      tenantId: db.tenant.id,
      type, requesterId: actor.id, subjectMemberId,
      subjectAssetId: typeof req.body?.subjectAssetId === 'string' ? req.body.subjectAssetId : undefined,
      title, reason, payload, status: 'draft', createdAt: now, updatedAt: now, currentStep: 0,
    };
    db.approvalRequests.push(request);
    logApprovalEvent(request.id, actor.id, 'create', `신청서 [${title}] 작성`);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '결재신청작성', `신청 [${title}] 작성 (유형 ${type})`);
    saveDatabase(db);
    res.status(201).json({ request });
  });

  app.post('/api/approvals/:id/submit', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    const request = db.approvalRequests.find((r) => r.id === req.params.id);
    if (!request) { res.status(404).json({ code: 'NOT_FOUND', message: '신청서를 찾을 수 없습니다.' }); return; }
    if (request.requesterId !== actor.id) {
      sendForbidden(res, '신청자 본인'); return;
    }
    if (request.status !== 'draft' && request.status !== 'changes_requested' && request.status !== 'rejected') {
      res.status(409).json({ code: 'INVALID_STATE', message: '현재 상태에서는 제출할 수 없습니다.' }); return;
    }
    // 보완·반려 후 재상신은 변경 이력을 남긴다
    const approverId = defaultApproverFor(request);
    if (!approverId) {
      res.status(422).json({ code: 'NO_APPROVER', message: '본인을 제외한 결재자가 없어 제출할 수 없습니다.' }); return;
    }
    request.status = 'submitted';
    request.updatedAt = new Date().toISOString();
    request.currentStep = 1;
    db.approvalSteps = db.approvalSteps.filter((s) => s.requestId !== request.id);
    db.approvalSteps.push({
      id: `APS-${request.id}-1`, requestId: request.id, sequence: 1, approverId,
    });
    logApprovalEvent(request.id, actor.id, 'submit', '신청서 제출');
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '결재신청제출',
      `신청 [${request.title}] 제출 — 결재자 [${approverId}]`);
    saveDatabase(db);
    res.json({ request });
  });

  app.post('/api/approvals/:id/decisions', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    const request = db.approvalRequests.find((r) => r.id === req.params.id);
    if (!request) { res.status(404).json({ code: 'NOT_FOUND', message: '신청서를 찾을 수 없습니다.' }); return; }
    const decision = req.body?.decision as ApprovalDecision;
    if (!['approve', 'reject', 'request_changes'].includes(decision)) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '결정 값이 올바르지 않습니다.' }); return;
    }
    if (request.status !== 'submitted' && request.status !== 'reviewing') {
      res.status(409).json({ code: 'INVALID_STATE', message: '결재 대기 상태가 아닙니다.' }); return;
    }
    const step = db.approvalSteps.find((s) => s.requestId === request.id && s.sequence === request.currentStep && !s.decision);
    if (!step) { res.status(409).json({ code: 'NO_PENDING_STEP', message: '대기 중인 결재 단계가 없습니다.' }); return; }
    // 지정 결재자만 처리 가능
    if (step.approverId !== actor.id) { sendForbidden(res, '지정 결재자'); return; }
    // 자기승인 방지(신청자=결재자) — 처리 중 단계에서 한 번 더 검증
    if (request.requesterId === actor.id) {
      res.status(403).json({ code: 'SEPARATION_OF_DUTIES', message: '신청자 본인은 결재할 수 없습니다.' }); return;
    }
    const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim() : '';
    // 반려·보완은 사유 필수
    if (decision !== 'approve' && !comment) {
      res.status(400).json({ code: 'REASON_REQUIRED', message: '반려·보완 요청에는 사유가 필요합니다.' }); return;
    }
    step.decision = decision;
    step.comment = comment;
    step.decidedAt = new Date().toISOString();
    if (decision === 'approve') {
      request.status = 'approved'; // 승인 ≠ 실행. 실제 권한/자산 변경은 /execute에서만
    } else {
      request.status = decision === 'reject' ? 'rejected' : 'changes_requested';
    }
    request.updatedAt = new Date().toISOString();
    logApprovalEvent(request.id, actor.id, 'decide', `결재 ${decision}${comment ? ` — ${comment.slice(0, 80)}` : ''}`);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '결재처리',
      `신청 [${request.title}] ${decision} — ${comment.slice(0, 80)}`);
    saveDatabase(db);
    res.json({ request, step });
  });

  app.post('/api/approvals/:id/execute', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자'); return;
    }
    const request = db.approvalRequests.find((r) => r.id === req.params.id);
    if (!request) { res.status(404).json({ code: 'NOT_FOUND', message: '신청서를 찾을 수 없습니다.' }); return; }
    if (request.status !== 'approved' && request.status !== 'processing') {
      res.status(409).json({ code: 'NOT_APPROVED', message: '승인되지 않은 신청은 실행할 수 없습니다.' }); return;
    }
    if (request.requesterId === actor.id) {
      res.status(403).json({ code: 'SEPARATION_OF_DUTIES', message: '신청자 본인은 실행할 수 없습니다.' }); return;
    }
    const note = typeof req.body?.executionNote === 'string' ? req.body.executionNote.trim() : '';
    if (!note) { res.status(400).json({ code: 'EVIDENCE_REQUIRED', message: '실행 증적 메모가 필요합니다.' }); return; }
    request.status = 'completed';
    request.executedAt = new Date().toISOString();
    request.executedBy = actor.id;
    request.executionNote = note;
    request.updatedAt = request.executedAt;
    logApprovalEvent(request.id, actor.id, 'execute', `실행 완료 — ${note.slice(0, 80)}`);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '결재실행완료',
      `신청 [${request.title}] 실행 완료 — ${note.slice(0, 80)}`);
    saveDatabase(db);
    res.json({ request });
  });

  app.post('/api/approvals/:id/cancel', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    const request = db.approvalRequests.find((r) => r.id === req.params.id);
    if (!request) { res.status(404).json({ code: 'NOT_FOUND', message: '신청서를 찾을 수 없습니다.' }); return; }
    if (request.requesterId !== actor.id) { sendForbidden(res, '신청자 본인'); return; }
    if (['completed', 'cancelled', 'expired'].includes(request.status)) {
      res.status(409).json({ code: 'INVALID_STATE', message: '이미 종료된 신청입니다.' }); return;
    }
    request.status = 'cancelled';
    request.updatedAt = new Date().toISOString();
    logApprovalEvent(request.id, actor.id, 'cancel', '신청 취소');
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '결재취소', `신청 [${request.title}] 취소`);
    saveDatabase(db);
    res.json({ request });
  });

  // ── P4 (자산·계정 생명주기) ─────────────────────────────────────────
  app.get('/api/assets/:id/assignments', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const asset = db.assets.find((a) => a.id === req.params.id);
    if (!asset) { res.status(404).json({ code: 'NOT_FOUND', message: '자산을 찾을 수 없습니다.' }); return; }
    // 소유자 또는 관리자만 배정 이력 조회
    const actor = req.currentMember!;
    if (asset.ownerId !== actor.id && !canPerform(actor.rbacRole, 'ASSET_WRITE_ANY')) {
      sendForbidden(res, '자산 소유자 또는 관리자'); return;
    }
    res.json({ assignments: db.assetAssignments.filter((a) => a.assetId === asset.id) });
  });

  app.post('/api/assets/:id/assignments', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'ASSET_WRITE_ANY')) {
      sendForbidden(res, 'Owner 또는 보안관리자'); return;
    }
    const asset = db.assets.find((a) => a.id === req.params.id);
    if (!asset) { res.status(404).json({ code: 'NOT_FOUND', message: '자산을 찾을 수 없습니다.' }); return; }
    const action = req.body?.action as AssetAssignmentAction;
    if (!['ASSIGN', 'RETURN', 'TRANSFER', 'DISPOSE'].includes(action)) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '올바른 배정 유형이 아닙니다.' }); return;
    }
    const memberId = typeof req.body?.memberId === 'string' ? req.body.memberId.trim() : '';
    if (action === 'ASSIGN' || action === 'TRANSFER') {
      if (!db.members.some((m) => m.id === memberId && m.status === '재직중')) {
        res.status(422).json({ code: 'INVALID_MEMBER', message: '재직중인 임직원을 지정해 주세요.' }); return;
      }
    }
    // 결재 연동: 승인된 신청만 실제 자산 상태 변경 가능(승인·실행 분리)
    const approvalId = typeof req.body?.approvalRequestId === 'string' ? req.body.approvalRequestId : '';
    if (approvalId) {
      const approval = db.approvalRequests.find((r) => r.id === approvalId);
      if (!approval || approval.status !== 'completed') {
        res.status(422).json({ code: 'APPROVAL_REQUIRED', message: '승인 후 실행 완료된 결재가 필요합니다.' }); return;
      }
      if (approval.requesterId === actor.id) {
        res.status(403).json({ code: 'SEPARATION_OF_DUTIES', message: '신청자 본인은 자산을 실행할 수 없습니다.' }); return;
      }
    }
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : '';
    if (!note) { res.status(400).json({ code: 'EVIDENCE_REQUIRED', message: '배정·회수 증적 메모가 필요합니다.' }); return; }

    const before = asset.ownerId;
    const assignment: AssetAssignment = {
      id: `ASG-${Date.now()}-${db.assetAssignments.length + 1}`,
      assetId: asset.id,
      memberId: action === 'ASSIGN' || action === 'TRANSFER' ? memberId : null,
      action, actorId: actor.id, at: new Date().toISOString(), note,
      ...(approvalId ? { approvalRequestId: approvalId } : {}),
    };
    if (action === 'ASSIGN' || action === 'TRANSFER') {
      asset.ownerId = memberId;
      asset.status = '운용중';
    } else if (action === 'RETURN') {
      asset.ownerId = null;
      asset.status = '가용(보관)';
    } else {
      asset.ownerId = null;
      asset.status = '폐기';
      asset.disposalReason = note;
    }
    db.assetAssignments.push(assignment);
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '자산배정변경',
      `자산 [${asset.name}] ${action} — 소유자 ${before ?? '없음'} → ${asset.ownerId ?? '없음'} — ${note.slice(0, 80)}`);
    res.status(201).json({ assignment, asset });
  });

  app.get('/api/accounts', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    const privileged = canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE') || actor.rbacRole === 'AUDITOR';
    const memberId = typeof req.query.memberId === 'string' ? req.query.memberId : '';
    const accounts = db.employeeAccounts.filter((a) =>
      (privileged || a.memberId === actor.id) && (!memberId || a.memberId === memberId));
    res.json({ accounts });
  });

  app.post('/api/accounts', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자'); return;
    }
    const memberId = typeof req.body?.memberId === 'string' ? req.body.memberId.trim() : '';
    const provider = typeof req.body?.provider === 'string' ? req.body.provider.trim() : '';
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    if (!db.members.some((m) => m.id === memberId)) {
      res.status(404).json({ code: 'MEMBER_NOT_FOUND', message: '임직원을 찾을 수 없습니다.' }); return;
    }
    if (!provider || !username) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '공급자와 계정명이 필요합니다.' }); return;
    }
    // 비밀값(username에 비밀번호/토큰 포함)이 아닌 메타데이터만 저장
    if (/password|secret|token|apikey/i.test(username)) {
      res.status(400).json({ code: 'SECRET_VALUE_REJECTED', message: '인증 비밀값은 계정명으로 저장할 수 없습니다.' }); return;
    }
    const reviewDays = Number(req.body?.reviewDays);
    const days = Number.isFinite(reviewDays) && reviewDays > 0 ? Math.min(reviewDays, 365) : 180;
    const now = new Date();
    const account: EmployeeAccount = {
      id: `ACC-${Date.now()}-${db.employeeAccounts.length + 1}`,
      memberId, provider, username,
      privilege: typeof req.body?.privilege === 'string' ? req.body.privilege.trim().slice(0, 80) : 'reader',
      status: 'ACTIVE', provisionedAt: now.toISOString(),
      reviewDueAt: new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      note: typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : undefined,
    };
    db.employeeAccounts.push(account);
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '계정발급',
      `계정 [${provider}/${username}] 발급 — 임직원 [${memberId}]`);
    res.status(201).json({ account });
  });

  app.patch('/api/accounts/:id', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자'); return;
    }
    const account = db.employeeAccounts.find((a) => a.id === req.params.id);
    if (!account) { res.status(404).json({ code: 'NOT_FOUND', message: '계정을 찾을 수 없습니다.' }); return; }
    const status = req.body?.status as AccountStatus;
    if (status && !['ACTIVE', 'SUSPENDED', 'REVOKED', 'PENDING'].includes(status)) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '올바른 계정 상태가 아닙니다.' }); return;
    }
    if (status === 'REVOKED' && !req.body?.note) {
      res.status(422).json({ code: 'EVIDENCE_REQUIRED', message: '계정 회수에는 증적 메모가 필요합니다.' }); return;
    }
    const before = account.status;
    if (status) {
      account.status = status;
      if (status === 'REVOKED') account.revokedAt = new Date().toISOString();
    }
    if (typeof req.body?.lastReviewedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.lastReviewedAt)) {
      account.lastReviewedAt = req.body.lastReviewedAt;
      const reviewDays = Number(req.body?.reviewDays);
      const days = Number.isFinite(reviewDays) && reviewDays > 0 ? Math.min(reviewDays, 365) : 180;
      account.reviewDueAt = new Date(new Date(req.body.lastReviewedAt).getTime() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    }
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '계정상태변경',
      `계정 [${account.provider}/${account.username}] ${before} → ${account.status}`);
    res.json({ account });
  });

  app.post('/api/accounts/:id/review', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자'); return;
    }
    const account = db.employeeAccounts.find((a) => a.id === req.params.id);
    if (!account) { res.status(404).json({ code: 'NOT_FOUND', message: '계정을 찾을 수 없습니다.' }); return; }
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    if (!note) { res.status(422).json({ code: 'EVIDENCE_REQUIRED', message: '정기 검토 결과 메모가 필요합니다.' }); return; }
    const today = new Date().toISOString().slice(0, 10);
    account.lastReviewedAt = today;
    const reviewDays = Number(req.body?.reviewDays);
    const days = Number.isFinite(reviewDays) && reviewDays > 0 ? Math.min(reviewDays, 365) : 180;
    account.reviewDueAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    account.note = note.slice(0, 500);
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '계정정기검토',
      `계정 [${account.provider}/${account.username}] 검토 완료 — ${note.slice(0, 80)}`);
    res.json({ account });
  });

  // 멤버 삭제(관리자: MEMBER_WRITE) — 조직 · 멤버 허브에서 자원 연결 해제
  app.delete('/api/members/:id', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'MEMBER_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }

    const idx = db.members.findIndex((m) => m.id === req.params.id);
    if (idx < 0) {
      res.status(404).json({ code: 'MEMBER_NOT_FOUND', message: '멤버를 찾을 수 없습니다.' });
      return;
    }

    const removed = db.members[idx];
    db.members.splice(idx, 1);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '멤버삭제',
      `임직원 ${removed.name}(${removed.dept}) 등록 삭제`
    );
    saveDatabase(db);
    res.json({ ok: true, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  // Assets
  app.post('/api/assets', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'ASSET_WRITE_ANY')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const category = req.body?.category as AssetCategory;
    const cia = req.body?.cia as CiaGrade;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';
    const location =
      typeof req.body?.location === 'string' ? req.body.location.trim() : '';
    const ownerId =
      typeof req.body?.ownerId === 'string' && req.body.ownerId.trim()
        ? req.body.ownerId.trim()
        : null;

    const validCats: AssetCategory[] = [
      '하드웨어',
      '클라우드/SaaS',
      '소프트웨어',
      '네트워크/보안',
      '문서/데이터',
    ];
    const validCia: CiaGrade[] = ['상', '중', '하'];

    if (!validCats.includes(category) || !validCia.includes(cia) || !name || !serial || !location) {
      res.status(400).json({
        code: 'INVALID_ASSET',
        message: '자산 분류, CIA 등급, 자산명, 시리얼, 장소를 정확히 입력해 주세요.',
      });
      return;
    }

    if (ownerId && !db.members.some((m) => m.id === ownerId)) {
      res.status(400).json({
        code: 'OWNER_NOT_FOUND',
        message: '선택한 책임자를 찾을 수 없습니다.',
      });
      return;
    }

    const maxSeq = db.assets.reduce((max, a) => {
      const m = a.id.match(/(\d+)$/);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);
    const newId = `${db.tenant.docPrefix}-${String(maxSeq + 1).padStart(4, '0')}`;
    const today = new Date().toISOString().slice(0, 10);

    const asset = {
      id: newId,
      category,
      name,
      serial,
      location,
      ownerId,
      cia,
      status: '운용중' as const,
      acquiredAt: today,
      threat: db.tenant.defaultThreat,
      treatment: '위험감소' as const,
      mappedControl: '1.2.1 정보자산 식별',
    };

    db.assets.unshift(asset);
    const ownerName = ownerId
      ? db.members.find((m) => m.id === ownerId)?.name ?? ownerId
      : '미지정';
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '신규자산등록',
      `${asset.id} (${asset.name}) 등록 완료 — CIA [${asset.cia}], 책임자 [${ownerName}]`
    );
    saveDatabase(db);
    res.status(201).json({ asset, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.patch('/api/assets/:id', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    const asset = db.assets.find((a) => a.id === req.params.id);
    if (!asset) {
      res.status(404).json({ code: 'NOT_FOUND', message: '자산을 찾을 수 없습니다.' });
      return;
    }

    const isOwner = asset.ownerId === actor.id;
    if (
      !canPerform(actor.rbacRole, 'ASSET_WRITE_ANY') &&
      !canPerform(actor.rbacRole, 'ASSET_WRITE_OWN', isOwner)
    ) {
      sendForbidden(res, '보안관리자 또는 해당 자산 책임자');
      return;
    }

    const changes: string[] = [];
    if ('ownerId' in req.body) {
      const nextOwnerId =
        typeof req.body.ownerId === 'string' && req.body.ownerId.trim()
          ? req.body.ownerId.trim()
          : null;
      if (nextOwnerId && !db.members.some((m) => m.id === nextOwnerId)) {
        res.status(400).json({ code: 'INVALID_OWNER', message: '유효하지 않은 책임자입니다.' });
        return;
      }
      asset.ownerId = nextOwnerId;
      const ownerName = nextOwnerId
        ? db.members.find((m) => m.id === nextOwnerId)?.name ?? nextOwnerId
        : '미지정';
      changes.push(`책임자 → ${ownerName}`);
    }

    if (typeof req.body?.status === 'string') {
      const nextStatus = req.body.status as AssetStatus;
      const validStatuses: AssetStatus[] = ['운용중', '반납대기', '가용(보관)', '폐기'];
      if (!validStatuses.includes(nextStatus)) {
        res.status(400).json({ code: 'INVALID_STATUS', message: '유효하지 않은 자산 상태입니다.' });
        return;
      }
      asset.status = nextStatus;
      if (nextStatus === '가용(보관)') {
        for (const off of db.offboardings) {
          for (const t of off.tasks) {
            if (t.linkedAssetId === asset.id && !t.completed) {
              t.completed = true;
              t.completedAt = new Date().toISOString();
              t.completedBy = actor.id;
            }
          }
          if (
            off.status !== '승인완료' &&
            off.tasks.length > 0 &&
            off.tasks.every((t) => t.completed)
          ) {
            off.status = '승인대기';
          }
        }
      }
      if (nextStatus === '폐기' && typeof req.body?.disposalReason === 'string') {
        asset.disposalReason = req.body.disposalReason.trim();
      }
      changes.push(`상태 → ${nextStatus}`);
    }

    if (typeof req.body?.cia === 'string' && ['상', '중', '하'].includes(req.body.cia)) {
      asset.cia = req.body.cia as CiaGrade;
      changes.push(`CIA → ${asset.cia}`);
    }

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '정보자산변경',
      `${asset.id} (${asset.name}) 변경: ${changes.join(', ') || '속성 갱신'}`
    );
    saveDatabase(db);
    res.json({ asset, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  // Shadow IT Discovery & Governance
  app.post('/api/shadow-it', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'SHADOW_IT_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const appName =
      typeof req.body?.appName === 'string' ? req.body.appName.trim() : '';
    const category = req.body?.category as ShadowItCategory;
    const discoveredVia = req.body?.discoveredVia as ShadowItSource;
    const userId =
      typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    const riskLevel = req.body?.riskLevel as CiaGrade;
    const dataExposure =
      typeof req.body?.dataExposure === 'string'
        ? req.body.dataExposure.trim()
        : '';

    const validCats: ShadowItCategory[] = [
      '생성형 AI',
      '협업 SaaS',
      '클라우드/스토리지',
      '원격/개발도구',
    ];
    const validSources: ShadowItSource[] = [
      '방화벽 로그',
      '법인카드 내역',
      'SSO 감사',
      'EDR 탐지',
    ];
    const user = db.members.find((m) => m.id === userId);

    if (
      !appName ||
      !validCats.includes(category) ||
      !validSources.includes(discoveredVia) ||
      !user ||
      !['상', '중', '하'].includes(riskLevel) ||
      !dataExposure
    ) {
      res.status(400).json({
        code: 'INVALID_SHADOW_IT',
        message: '서비스명, 분류, 탐지 경로, 사용자, 위험도, 노출 우려 내역을 모두 입력해 주세요.',
      });
      return;
    }

    const nextNum = String(db.shadowIts.length + 1).padStart(3, '0');
    const item = {
      id: `SHW-${nextNum}`,
      appName,
      category,
      discoveredVia,
      userId: user.id,
      dept: user.dept,
      riskLevel,
      dataExposure,
      status: '미승인(탐지)' as const,
      detectedAt: new Date().toISOString().slice(0, 10),
      linkedAssetId: null,
    };

    db.shadowIts.unshift(item);
    // If user is currently in offboarding, automatically add revocation task
    const activeOff = db.offboardings.find(
      (o) => o.memberId === user.id && o.status !== '승인완료'
    );
    if (activeOff) {
      activeOff.tasks.push({
        id: `TSK-${Date.now()}-shw`,
        type: 'ACCOUNT_REVOKE',
        title: `섀도우 IT 계정 해지: ${item.appName} (${item.id})`,
        linkedAssetId: null,
        linkedShadowItId: item.id,
        completed: false,
      });
      if (activeOff.status === '승인대기') {
        activeOff.status = '진행중';
      }
    }

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '섀도우IT등록',
      `비인가 서비스 [${item.id}] ${item.appName} 탐지 등록 (사용자: ${user.name}/${user.dept})`
    );
    saveDatabase(db);
    res.status(201).json({ item, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.patch(
    '/api/shadow-it/:id/action',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'SHADOW_IT_WRITE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const item = db.shadowIts.find((s) => s.id === req.params.id);
      if (!item) {
        res.status(404).json({ code: 'NOT_FOUND', message: '섀도우 IT 항목을 찾을 수 없습니다.' });
        return;
      }

      const action = String(req.body?.action || '').toUpperCase();
      const today = new Date().toISOString().slice(0, 10);

      if (action === 'PROMOTE') {
        if (item.status === '공식편입' && item.linkedAssetId) {
          res.status(409).json({
            code: 'ALREADY_PROMOTED',
            message: '이미 공식 정보자산으로 편입된 항목입니다.',
          });
          return;
        }
        const maxSeq = db.assets.reduce((max, a) => {
          const m = a.id.match(/(\d+)$/);
          return m ? Math.max(max, Number(m[1])) : max;
        }, 0);
        const newAssetId = `${db.tenant.docPrefix}-${String(maxSeq + 1).padStart(4, '0')}`;
        const owner = db.members.find((m) => m.id === item.userId);
        const isOffboardingUser = owner && owner.status === '퇴직진행';

        const promotedAsset = {
          id: newAssetId,
          category: '클라우드/SaaS' as const,
          name: `${item.appName} [섀도우IT 편입]`,
          serial: `SHW-${item.id}`,
          location: `클라우드 / ${item.dept}`,
          ownerId: item.userId,
          cia: item.riskLevel,
          status: (isOffboardingUser ? '반납대기' : '운용중') as AssetStatus,
          acquiredAt: today,
          threat: db.tenant.defaultThreat,
          treatment: '위험감소' as const,
          mappedControl: '1.2.1 정보자산 식별',
        };
        db.assets.unshift(promotedAsset);
        item.status = '공식편입';
        item.linkedAssetId = promotedAsset.id;
        item.resolvedAt = today;

        // Update any linked offboarding task to track the newly promoted asset ID
        for (const off of db.offboardings) {
          if (off.memberId === item.userId && off.status !== '승인완료') {
            const existingTask = off.tasks.find((t) => t.linkedShadowItId === item.id);
            if (existingTask) {
              existingTask.linkedAssetId = promotedAsset.id;
              existingTask.title = `연동 자산 회수/반납: ${promotedAsset.name} (${promotedAsset.id})`;
            } else {
              off.tasks.push({
                id: `TSK-${Date.now()}-prm`,
                type: 'ACCOUNT_REVOKE',
                title: `연동 자산 회수/반납: ${promotedAsset.name} (${promotedAsset.id})`,
                linkedAssetId: promotedAsset.id,
                linkedShadowItId: item.id,
                completed: false,
              });
            }
          }
        }

        appendAuditRow(
          db,
          actor.id,
          `${actor.name} (${actor.dept})`,
          '섀도우IT자산편입',
          `${item.id} (${item.appName}) → 공식 정보자산 [${promotedAsset.id}] 편입 및 책임자(${owner?.name ?? '-'}) 연동`
        );
      } else if (action === 'BLOCK') {
        item.status = '차단완료';
        item.resolvedAt = today;
        for (const off of db.offboardings) {
          if (off.status === '승인완료') continue;
          for (const t of off.tasks) {
            if (t.linkedShadowItId === item.id && !t.completed) {
              t.completed = true;
              t.completedAt = new Date().toISOString();
              t.completedBy = actor.id;
            }
          }
          if (off.tasks.length > 0 && off.tasks.every((t) => t.completed)) {
            off.status = '승인대기';
          }
        }
        appendAuditRow(
          db,
          actor.id,
          `${actor.name} (${actor.dept})`,
          '섀도우IT차단',
          `비인가 서비스 [${item.id}] ${item.appName} 접근 차단 및 계정 회수 완료`
        );
      } else if (action === 'REVIEW') {
        item.status = '검토중';
        appendAuditRow(
          db,
          actor.id,
          `${actor.name} (${actor.dept})`,
          '섀도우IT검토',
          `${item.id} (${item.appName}) 보안성 검토 상태로 전환`
        );
      } else {
        res.status(400).json({ code: 'INVALID_ACTION', message: '유효하지 않은 섀도우 IT 조치입니다.' });
        return;
      }

      saveDatabase(db);
      res.json({ item, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  // Offboarding
  app.post('/api/offboardings', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'OFFBOARDING_CREATE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const memberId =
      typeof req.body?.memberId === 'string' ? req.body.memberId.trim() : '';
    const resignationDate =
      typeof req.body?.resignationDate === 'string'
        ? req.body.resignationDate.trim()
        : '';

    const targetMember = db.members.find((m) => m.id === memberId);
    if (!targetMember) {
      res.status(404).json({ code: 'MEMBER_NOT_FOUND', message: '임직원을 찾을 수 없습니다.' });
      return;
    }
    if (targetMember.status !== '재직중') {
      res.status(409).json({
        code: 'ALREADY_OFFBOARDING',
        message: '이미 퇴직 진행 중이거나 퇴직 완료된 임직원입니다.',
      });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(resignationDate)) {
      res.status(400).json({
        code: 'INVALID_DATE',
        message: '유효한 퇴직 예정일(YYYY-MM-DD)을 입력해 주세요.',
      });
      return;
    }

    const ownedAssets = db.assets.filter(
      (a) => a.ownerId === memberId && a.status !== '폐기'
    );
    const activeShadowIts = db.shadowIts.filter(
      (s) => s.userId === memberId && s.status !== '차단완료' && !s.linkedAssetId
    );
    const now = Date.now();
    const tasks: OffboardingTask[] = ownedAssets.map((a, idx) => {
      a.status = '반납대기';
      return {
        id: `TSK-${now}-${idx}`,
        type: a.category === '클라우드/SaaS' ? 'ACCOUNT_REVOKE' : 'ASSET_RETURN',
        title: `연동 자산 회수/반납: ${a.name} (${a.id})`,
        linkedAssetId: a.id,
        completed: false,
      };
    });

    activeShadowIts.forEach((s, idx) => {
      tasks.push({
        id: `TSK-${now}-shw-${idx}`,
        type: 'ACCOUNT_REVOKE',
        title: `섀도우 IT 계정 해지: ${s.appName} (${s.id})`,
        linkedAssetId: null,
        linkedShadowItId: s.id,
        completed: false,
      });
    });

    const enabledTemplates = db.offboardingTemplates.filter((t) => t.enabled);
    enabledTemplates.forEach((tpl, idx) => {
      tasks.push({
        id: `TSK-${now}-tpl-${idx}`,
        type: tpl.type,
        title: tpl.title,
        linkedAssetId: null,
        completed: false,
      });
    });

    targetMember.status = '퇴직진행';
    const nextNum = String(db.offboardings.length + 1).padStart(3, '0');
    const newOff = {
      id: `OFF-${nextNum}`,
      memberId,
      createdBy: actor.id,
      resignationDate,
      status: '진행중' as const,
      approvedBy: null,
      tasks,
    };
    db.offboardings.unshift(newOff);

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '퇴직자등록',
      `${targetMember.name}(${targetMember.dept}) 퇴직 프로세스 생성 — 보유 자산 ${ownedAssets.length}건 · 섀도우 IT ${activeShadowIts.length}건 자동 연동`
    );
    saveDatabase(db);
    res.status(201).json({ offboarding: newOff, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.patch(
    '/api/offboardings/:id/tasks/:taskId',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      const off = db.offboardings.find((o) => o.id === req.params.id);
      if (!off) {
        res.status(404).json({ code: 'NOT_FOUND', message: '퇴직 건을 찾을 수 없습니다.' });
        return;
      }
      if (off.status === '승인완료') {
        res.status(409).json({
          code: 'ALREADY_APPROVED',
          message: '최종 승인 완료된 퇴직 건은 수정할 수 없습니다.',
        });
        return;
      }

      const task = off.tasks.find((t) => t.id === req.params.taskId);
      if (!task) {
        res.status(404).json({ code: 'TASK_NOT_FOUND', message: '체크리스트 항목을 찾을 수 없습니다.' });
        return;
      }

      const linkedAsset = task.linkedAssetId
        ? db.assets.find((a) => a.id === task.linkedAssetId)
        : null;
      const isOwnTask = linkedAsset?.ownerId === actor.id;

      if (
        !canPerform(actor.rbacRole, 'OFFBOARDING_TASK_ANY') &&
        !canPerform(actor.rbacRole, 'OFFBOARDING_TASK_OWN', isOwnTask)
      ) {
        sendForbidden(res, '보안관리자 또는 해당 자산 책임자');
        return;
      }

      const nextCompleted =
        typeof req.body?.completed === 'boolean' ? req.body.completed : !task.completed;
      task.completed = nextCompleted;
      task.completedAt = nextCompleted ? new Date().toISOString() : undefined;
      task.completedBy = nextCompleted ? actor.id : undefined;

      const emp = db.members.find((m) => m.id === off.memberId);

      if (task.linkedShadowItId) {
        const shw = db.shadowIts.find((s) => s.id === task.linkedShadowItId);
        if (shw && nextCompleted && shw.status !== '공식편입') {
          shw.status = '차단완료';
          shw.resolvedAt = new Date().toISOString().slice(0, 10);
        }
      }

      if (linkedAsset) {
        linkedAsset.status = nextCompleted ? '가용(보관)' : '반납대기';
        appendAuditRow(
          db,
          actor.id,
          `${actor.name} (${actor.dept})`,
          nextCompleted ? '자산·권한회수' : '회수상태취소',
          `${emp?.name ?? off.memberId} 퇴직 체크리스트 연동 — ${linkedAsset.id} (${linkedAsset.name}) 상태 [${linkedAsset.status}] 변경`
        );
      } else {
        appendAuditRow(
          db,
          actor.id,
          `${actor.name} (${actor.dept})`,
          '체크리스트점검',
          `${emp?.name ?? off.memberId} 퇴직 항목 [${task.title}] ${nextCompleted ? '완료' : '해제'}`
        );
      }

      const allCompleted = off.tasks.every((t) => t.completed);
      if (allCompleted) {
        off.status = '승인대기';
      } else {
        const today = new Date().toISOString().slice(0, 10);
        off.status = off.resignationDate < today ? '지연' : '진행중';
      }

      saveDatabase(db);
      res.json({ offboarding: off, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  // Admin: Add, Edit, Delete individual Offboarding checklist tasks
  app.post(
    '/api/offboardings/:id/tasks',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'OFFBOARDING_TASK_ANY')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const off = db.offboardings.find((o) => o.id === req.params.id);
      if (!off) {
        res.status(404).json({ code: 'NOT_FOUND', message: '퇴직 건을 찾을 수 없습니다.' });
        return;
      }
      if (off.status === '승인완료') {
        res.status(409).json({
          code: 'ALREADY_APPROVED',
          message: '최종 승인 완료된 퇴직 건에는 항목을 추가할 수 없습니다.',
        });
        return;
      }

      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const type = req.body?.type as TaskType;
      const validTypes: TaskType[] = [
        'ACCOUNT_REVOKE',
        'ASSET_RETURN',
        'HANDOVER',
        'NDA_SIGN',
      ];
      if (!title || !validTypes.includes(type)) {
        res.status(400).json({
          code: 'INVALID_TASK',
          message: '체크리스트 항목명과 유형을 올바르게 입력해 주세요.',
        });
        return;
      }

      const newTask: OffboardingTask = {
        id: `TSK-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        type,
        title,
        linkedAssetId: null,
        completed: false,
      };
      off.tasks.push(newTask);
      const today = new Date().toISOString().slice(0, 10);
      if (off.status === '승인대기') {
        off.status = off.resignationDate < today ? '지연' : '진행중';
      }

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '퇴직항목추가',
        `${off.id} 체크리스트 항목 추가: [${newTask.title}]`
      );
      saveDatabase(db);
      res.status(201).json({ task: newTask, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  app.put(
    '/api/offboardings/:id/tasks/:taskId',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'OFFBOARDING_TASK_ANY')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const off = db.offboardings.find((o) => o.id === req.params.id);
      if (!off) {
        res.status(404).json({ code: 'NOT_FOUND', message: '퇴직 건을 찾을 수 없습니다.' });
        return;
      }
      if (off.status === '승인완료') {
        res.status(409).json({
          code: 'ALREADY_APPROVED',
          message: '최종 승인 완료된 퇴직 건은 수정할 수 없습니다.',
        });
        return;
      }
      const task = off.tasks.find((t) => t.id === req.params.taskId);
      if (!task) {
        res.status(404).json({ code: 'TASK_NOT_FOUND', message: '체크리스트 항목을 찾을 수 없습니다.' });
        return;
      }

      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const type = req.body?.type as TaskType | undefined;
      const validTypes: TaskType[] = [
        'ACCOUNT_REVOKE',
        'ASSET_RETURN',
        'HANDOVER',
        'NDA_SIGN',
      ];
      if (!title) {
        res.status(400).json({ code: 'INVALID_TASK', message: '항목명을 입력해 주세요.' });
        return;
      }
      task.title = title;
      if (type && validTypes.includes(type)) {
        task.type = type;
      }

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '퇴직항목수정',
        `${off.id} 체크리스트 항목 수정 → [${task.title}]`
      );
      saveDatabase(db);
      res.json({ task, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  app.delete(
    '/api/offboardings/:id/tasks/:taskId',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'OFFBOARDING_TASK_ANY')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const off = db.offboardings.find((o) => o.id === req.params.id);
      if (!off) {
        res.status(404).json({ code: 'NOT_FOUND', message: '퇴직 건을 찾을 수 없습니다.' });
        return;
      }
      if (off.status === '승인완료') {
        res.status(409).json({
          code: 'ALREADY_APPROVED',
          message: '최종 승인 완료된 퇴직 건에서는 항목을 삭제할 수 없습니다.',
        });
        return;
      }

      const idx = off.tasks.findIndex((t) => t.id === req.params.taskId);
      if (idx === -1) {
        res.status(404).json({ code: 'TASK_NOT_FOUND', message: '체크리스트 항목을 찾을 수 없습니다.' });
        return;
      }
      if (off.tasks.length <= 1) {
        res.status(400).json({
          code: 'LAST_TASK_BLOCKED',
          message: '최소 1개 이상의 퇴직 보안 체크리스트 항목이 필요합니다.',
        });
        return;
      }

      const [removed] = off.tasks.splice(idx, 1);
      if (removed.linkedAssetId) {
        const asset = db.assets.find((a) => a.id === removed.linkedAssetId);
        if (asset && asset.status === '반납대기') {
          asset.status = '운용중';
        }
      }

      if (off.tasks.every((t) => t.completed)) {
        off.status = '승인대기';
      } else {
        const today = new Date().toISOString().slice(0, 10);
        off.status = off.resignationDate < today ? '지연' : '진행중';
      }

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '퇴직항목삭제',
        `${off.id} 체크리스트 항목 삭제: [${removed.title}]`
      );
      saveDatabase(db);
      res.json({ workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  app.post(
    '/api/offboardings/:id/approve',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'OFFBOARDING_APPROVE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const off = db.offboardings.find((o) => o.id === req.params.id);
      if (!off) {
        res.status(404).json({ code: 'NOT_FOUND', message: '퇴직 건을 찾을 수 없습니다.' });
        return;
      }
      if (off.status === '승인완료') {
        res.status(409).json({ code: 'ALREADY_APPROVED', message: '이미 최종 승인된 건입니다.' });
        return;
      }

      if (off.createdBy === actor.id && !db.tenant.allowOwnerSelfApprove) {
        res.status(403).json({
          code: 'SEPARATION_OF_DUTIES',
          message: '직무 분리 정책(BR-13)에 따라 등록자 본인은 최종 승인을 수행할 수 없습니다.',
        });
        return;
      }

      const emp = db.members.find((m) => m.id === off.memberId);
      const incomplete = off.tasks.filter((t) => !t.completed);
      if (incomplete.length > 0) {
        off.blockedAttempts = (off.blockedAttempts ?? 0) + 1;
        appendAuditRow(
          db,
          actor.id,
          `${actor.name} (${actor.dept})`,
          '퇴직승인차단',
          `${emp?.name ?? off.memberId}(${emp?.dept ?? '-'}) 미완료 통제 ${
            incomplete.length
          }건 잔여로 최종 퇴직 승인 차단 (누적 차단 ${off.blockedAttempts}회)`
        );
        saveDatabase(db);
        res.status(422).json({
          code: 'APPROVAL_BLOCKED',
          message: `보안 승인 차단: 미완료 통제 항목이 ${incomplete.length}건 남아있습니다. (차단 이력이 감사 체인에 기록되었습니다)`,
          blockedAttempts: off.blockedAttempts,
          workspace: buildWorkspaceSnapshot(db, actor.rbacRole),
        });
        return;
      }

      off.status = '승인완료';
      off.approvedBy = `${actor.name} (${actor.dept})`;
      off.approvedAt = new Date().toISOString();
      if (emp) emp.status = '퇴직완료';

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '최종퇴직승인',
        `${emp?.name ?? off.memberId}(${emp?.dept ?? '-'}) 모든 자산·계정 회수 서버 검증 완료 및 최종 퇴직 승인`
      );
      saveDatabase(db);
      res.json({ offboarding: off, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  // Vulnerabilities
  app.patch(
    '/api/vulnerabilities/:id/status',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      const vuln = db.vulnerabilities.find((v) => v.id === req.params.id);
      if (!vuln) {
        res.status(404).json({ code: 'NOT_FOUND', message: '취약점 항목을 찾을 수 없습니다.' });
        return;
      }

      const asset = db.assets.find((a) => a.id === vuln.assetId);
      const isOwn = asset?.ownerId === actor.id;
      if (
        !canPerform(actor.rbacRole, 'VULN_WRITE_ANY') &&
        !canPerform(actor.rbacRole, 'VULN_WRITE_OWN', isOwn)
      ) {
        sendForbidden(res, '보안관리자 또는 대상 자산 책임자');
        return;
      }

      const nextStatus = req.body?.status as VulnStatus;
      const validStatuses: VulnStatus[] = ['미조치', '조치중', '조치완료', '예외승인'];
      if (!validStatuses.includes(nextStatus)) {
        res.status(400).json({ code: 'INVALID_STATUS', message: '유효하지 않은 조치 상태입니다.' });
        return;
      }

      const prevScore = asset
        ? calculateAssetRisk(asset, db.vulnerabilities, db.tenant).riskScore
        : null;
      const oldStatus = vuln.status;
      vuln.status = nextStatus;

      if (typeof req.body?.evidenceNote === 'string') {
        vuln.evidenceNote = req.body.evidenceNote.trim();
      }
      if (nextStatus === '예외승인') {
        vuln.exceptionReason =
          typeof req.body?.exceptionReason === 'string' && req.body.exceptionReason.trim()
            ? req.body.exceptionReason.trim()
            : '운영 호환성 검토 및 대체 통제 적용';
        vuln.exceptionExpiresAt =
          typeof req.body?.exceptionExpiresAt === 'string' && req.body.exceptionExpiresAt.trim()
            ? req.body.exceptionExpiresAt.trim()
            : new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
      }

      const nextScore = asset
        ? calculateAssetRisk(asset, db.vulnerabilities, db.tenant).riskScore
        : null;

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '취약점조치변경',
        `[${vuln.id}] ${vuln.assetId} 상태 '${oldStatus}' → '${nextStatus}'` +
          (prevScore !== null && nextScore !== null
            ? ` (위험도 ${prevScore}점 → ${nextScore}점)`
            : '')
      );
      saveDatabase(db);
      res.json({
        vulnerability: vuln,
        prevScore,
        nextScore,
        workspace: buildWorkspaceSnapshot(db, actor.rbacRole),
      });
    }
  );

  app.post('/api/vulnerabilities', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'VULN_WRITE_ANY')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const domain = req.body?.domain as VulnDomain;
    const assetId = typeof req.body?.assetId === 'string' ? req.body.assetId.trim() : '';
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const guide = typeof req.body?.guide === 'string' ? req.body.guide.trim() : '';
    const severity = req.body?.severity as CiaGrade;

    const validDomains: VulnDomain[] = ['서버/OS', '네트워크/방화벽', '클라우드/SaaS', '웹/DB'];
    if (
      !validDomains.includes(domain) ||
      !db.assets.some((a) => a.id === assetId) ||
      !title ||
      !guide ||
      !['상', '중', '하'].includes(severity)
    ) {
      res.status(400).json({
        code: 'INVALID_VULNERABILITY',
        message: '진단 영역, 대상 자산, 점검 항목명, 권고 조치, 심각도를 모두 입력해 주세요.',
      });
      return;
    }

    const prefixMap: Record<VulnDomain, string> = {
      '서버/OS': 'SRV',
      '네트워크/방화벽': 'NET',
      '클라우드/SaaS': 'CLD',
      '웹/DB': 'WEB',
    };
    const nextNum = String(db.vulnerabilities.length + 1).padStart(2, '0');
    const newVuln = {
      id: `${prefixMap[domain]}-${nextNum}`,
      domain,
      assetId,
      title,
      guide,
      severity,
      status: '미조치' as const,
      detectedAt: new Date().toISOString().slice(0, 10),
    };
    db.vulnerabilities.unshift(newVuln);

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '취약점항목추가',
      `[${newVuln.id}] ${newVuln.assetId} 수동 점검항목 추가 (${newVuln.severity}): ${newVuln.title}`
    );
    saveDatabase(db);
    res.status(201).json({ vulnerability: newVuln, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.put('/api/vulnerabilities/:id', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'VULN_WRITE_ANY')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const vuln = db.vulnerabilities.find((v) => v.id === req.params.id);
    if (!vuln) {
      res.status(404).json({ code: 'NOT_FOUND', message: '취약점 항목을 찾을 수 없습니다.' });
      return;
    }

    const validDomains: VulnDomain[] = ['서버/OS', '네트워크/방화벽', '클라우드/SaaS', '웹/DB'];
    if (typeof req.body?.domain === 'string' && validDomains.includes(req.body.domain as VulnDomain)) {
      vuln.domain = req.body.domain as VulnDomain;
    }
    if (typeof req.body?.assetId === 'string' && db.assets.some((a) => a.id === req.body.assetId)) {
      vuln.assetId = req.body.assetId;
    }
    if (typeof req.body?.title === 'string' && req.body.title.trim()) {
      vuln.title = req.body.title.trim();
    }
    if (typeof req.body?.guide === 'string' && req.body.guide.trim()) {
      vuln.guide = req.body.guide.trim();
    }
    if (typeof req.body?.severity === 'string' && ['상', '중', '하'].includes(req.body.severity)) {
      vuln.severity = req.body.severity as CiaGrade;
    }

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '취약점항목수정',
      `[${vuln.id}] 점검항목 수정 (${vuln.domain} · ${vuln.severity}): ${vuln.title}`
    );
    saveDatabase(db);
    res.json({ vulnerability: vuln, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.delete('/api/vulnerabilities/:id', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'VULN_WRITE_ANY')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const idx = db.vulnerabilities.findIndex((v) => v.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ code: 'NOT_FOUND', message: '취약점 항목을 찾을 수 없습니다.' });
      return;
    }

    const [removed] = db.vulnerabilities.splice(idx, 1);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '취약점항목삭제',
      `[${removed.id}] ${removed.assetId} 진단 항목 삭제: ${removed.title}`
    );
    saveDatabase(db);
    res.json({ workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.post(
    '/api/assets/:id/scans',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'VULN_WRITE_ANY')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const asset = db.assets.find((a) => a.id === req.params.id);
      if (!asset) {
        res.status(404).json({ code: 'NOT_FOUND', message: '대상 자산을 찾을 수 없습니다.' });
        return;
      }

      const candidateRules = db.scanRules.filter(
        (r) => r.enabled && r.categories.includes(asset.category)
      );
      const existingTitles = new Set(
        db.vulnerabilities
          .filter((v) => v.assetId === asset.id)
          .map((v) => v.title)
      );

      const matchedNewRule = candidateRules.find((r) => !existingTitles.has(r.title));

      if (!matchedNewRule) {
        appendAuditRow(
          db,
          actor.id,
          `${actor.name} (${actor.dept})`,
          '취약점스캔실행',
          `${asset.id} (${asset.name}) 활성 점검 스크립트 ${candidateRules.length}건 점검 완료 — 신규 취약점 없음`
        );
        saveDatabase(db);
        res.json({
          detected: null,
          clean: true,
          checkedRulesCount: candidateRules.length,
          workspace: buildWorkspaceSnapshot(db, actor.rbacRole),
        });
        return;
      }

      const uniqueCode = `${matchedNewRule.codePrefix}-${String(
        db.vulnerabilities.length + 1
      ).padStart(2, '0')}`;
      const newVuln = {
        id: uniqueCode,
        domain: matchedNewRule.domain,
        assetId: asset.id,
        title: matchedNewRule.title,
        guide: matchedNewRule.guide,
        severity: matchedNewRule.severity,
        status: '미조치' as const,
        detectedAt: new Date().toISOString().slice(0, 10),
      };
      db.vulnerabilities.unshift(newVuln);

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '취약점스캔실행',
        `${asset.id} (${asset.name}) 스크립트 [${matchedNewRule.id}] 실행 — 신규 항목 [${newVuln.id}] (${newVuln.severity}) 탐지`
      );
      saveDatabase(db);
      res.status(201).json({
        detected: newVuln,
        clean: false,
        checkedRulesCount: candidateRules.length,
        workspace: buildWorkspaceSnapshot(db, actor.rbacRole),
      });
    }
  );

  // Risks
  app.put('/api/risks/config', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'RISK_CONFIG_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const doaThreshold = Number(req.body?.doaThreshold);
    if (!Number.isFinite(doaThreshold) || doaThreshold < 4 || doaThreshold > 18) {
      res.status(400).json({
        code: 'INVALID_DOA',
        message: 'DoA 기준 점수는 4에서 18 사이여야 합니다.',
      });
      return;
    }

    const prevDoa = db.tenant.doaThreshold;
    const prevThreat = db.tenant.defaultThreat;
    const prevHighVuln = db.tenant.highVulnCount;
    db.tenant.doaThreshold = Math.round(doaThreshold);

    if ([1, 2, 3].includes(Number(req.body?.defaultThreat))) {
      db.tenant.defaultThreat = Number(req.body.defaultThreat) as 1 | 2 | 3;
    }
    if ([1, 2, 3, 4].includes(Number(req.body?.highVulnCount))) {
      db.tenant.highVulnCount = Number(req.body.highVulnCount);
    }

    const changes: string[] = [];
    if (prevDoa !== db.tenant.doaThreshold) {
      changes.push(`DoA ${prevDoa}점→${db.tenant.doaThreshold}점`);
    }
    if (prevThreat !== db.tenant.defaultThreat) {
      changes.push(`기본위협도 ${prevThreat}→${db.tenant.defaultThreat}`);
    }
    if (prevHighVuln !== db.tenant.highVulnCount) {
      changes.push(`고취약점 기준 ${prevHighVuln}건→${db.tenant.highVulnCount}건`);
    }

    if (changes.length > 0) {
      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '위험산식설정변경',
        `A5 위험 산식 파라미터 업데이트: ${changes.join(', ')}`
      );
    }
    saveDatabase(db);
    res.json({ tenant: db.tenant, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.patch(
    '/api/risks/:assetId/treatment',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'RISK_CONFIG_WRITE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const asset = db.assets.find((a) => a.id === req.params.assetId);
      if (!asset) {
        res.status(404).json({ code: 'NOT_FOUND', message: '자산을 찾을 수 없습니다.' });
        return;
      }

      const validTreatments: RiskTreatmentStrategy[] = [
        '위험감소',
        '위험수용',
        '위험전가',
        '위험회피',
      ];
      const details: string[] = [];

      if (typeof req.body?.treatment === 'string') {
        if (!validTreatments.includes(req.body.treatment as RiskTreatmentStrategy)) {
          res.status(400).json({ code: 'INVALID_TREATMENT', message: '유효하지 않은 위험처리 전략입니다.' });
          return;
        }
        asset.treatment = req.body.treatment as RiskTreatmentStrategy;
        details.push(`전략 [${asset.treatment}]`);
      }

      if (typeof req.body?.mappedControl === 'string' && req.body.mappedControl.trim()) {
        asset.mappedControl = req.body.mappedControl.trim();
        details.push(`통제항목 [${asset.mappedControl}]`);
      }

      if ([1, 2, 3].includes(Number(req.body?.threat))) {
        asset.threat = Number(req.body.threat) as 1 | 2 | 3;
        details.push(`위협도 [${asset.threat}]`);
      }

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '위험처리계획수정',
        `${asset.id} (${asset.name}) 위험관리 업데이트: ${details.join(', ')}`
      );
      saveDatabase(db);
      res.json({ asset, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  // SoA & Self-Check
  app.post('/api/admin/soa', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'SOA_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const domain = typeof req.body?.domain === 'string' ? req.body.domain.trim() : '';
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const applicable = req.body?.applicable === '미적용' ? '미적용' : '적용';
    const statement = typeof req.body?.statement === 'string' ? req.body.statement.trim() : '';
    const evidence = typeof req.body?.evidence === 'string' ? req.body.evidence.trim() : '';

    if (!code || !domain || !title || !statement) {
      res.status(400).json({
        code: 'INVALID_SOA',
        message: '통제번호, 영역, 통제항목명, 구현 내용을 모두 입력해 주세요.',
      });
      return;
    }
    if (db.soaControls.some((c) => c.code === code)) {
      res.status(409).json({
        code: 'DUPLICATE_CODE',
        message: '이미 존재하는 통제번호입니다.',
      });
      return;
    }

    const ctrl: SoAControl = {
      code,
      domain,
      title,
      applicable,
      status: '미이행',
      statement,
      evidence: evidence || '증적 미등록',
    };
    db.soaControls.push(ctrl);

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '통제항목추가',
      `ISMS-P 통제항목 [${ctrl.code} ${ctrl.title}] 추가`
    );
    saveDatabase(db);
    res.status(201).json({ control: ctrl, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.patch('/api/soa/:code', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'SOA_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const ctrl = db.soaControls.find((c) => c.code === req.params.code);
    if (!ctrl) {
      res.status(404).json({ code: 'NOT_FOUND', message: '통제항목을 찾을 수 없습니다.' });
      return;
    }

    const validStatuses: SoaStatus[] = ['이행완료', '부분이행', '미이행'];
    if (typeof req.body?.status === 'string') {
      if (!validStatuses.includes(req.body.status as SoaStatus)) {
        res.status(400).json({ code: 'INVALID_STATUS', message: '유효하지 않은 이행 수준입니다.' });
        return;
      }
      ctrl.status = req.body.status as SoaStatus;
    }
    if (typeof req.body?.domain === 'string' && req.body.domain.trim()) {
      ctrl.domain = req.body.domain.trim();
    }
    if (typeof req.body?.title === 'string' && req.body.title.trim()) {
      ctrl.title = req.body.title.trim();
    }
    if (req.body?.applicable === '적용' || req.body?.applicable === '미적용') {
      ctrl.applicable = req.body.applicable;
    }
    if (typeof req.body?.evidence === 'string' && req.body.evidence.trim()) {
      ctrl.evidence = req.body.evidence.trim();
    }
    if (typeof req.body?.statement === 'string' && req.body.statement.trim()) {
      ctrl.statement = req.body.statement.trim();
    }

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '운영명세서수정',
      `ISMS-P [${ctrl.code} ${ctrl.title}] 상태 [${ctrl.status}] 업데이트`
    );
    saveDatabase(db);
    res.json({ control: ctrl, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.delete('/api/admin/soa/:code', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'SOA_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const idx = db.soaControls.findIndex((c) => c.code === req.params.code);
    if (idx === -1) {
      res.status(404).json({ code: 'NOT_FOUND', message: '통제항목을 찾을 수 없습니다.' });
      return;
    }

    const [removed] = db.soaControls.splice(idx, 1);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '통제항목삭제',
      `ISMS-P 통제항목 [${removed.code} ${removed.title}] 삭제`
    );
    saveDatabase(db);
    res.json({ workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  // ── 멀티테넌트: 고객 관리 API ──────────────────────────────────────
  app.get('/api/admin/tenants', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'TENANT_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }
    res.json({ tenants: Object.keys(getAllTenantStates()) });
  });

  app.post('/api/admin/tenants', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'TENANT_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }
    const { id, name, plan, assetLimit, memberLimit, isInternal } = req.body ?? {};
    if (!id) {
      res.status(400).json({ code: 'MISSING_ID', message: '테넌트 ID가 필요합니다.' });
      return;
    }
    const db: PersistedDatabase = {
      tenant: {
        id,
        name: typeof name === 'string' ? name : id,
        docPrefix: typeof name === 'string' ? name.replace(/[^A-Z0-9]/g, '').substring(0, 6).toUpperCase() : 'SEC',
        doaThreshold: 9,
        defaultThreat: 2,
        highVulnCount: 2,
        // P0 (S5) 직무분리(자기승인 방지): 신규 테넌트도 '등록자 본인 승인'은 차단이 기본값이다.
        // 운영자가 필요 시 명시적으로 허용하도록 한다(시드와 동일한 안전 기본값).
        allowOwnerSelfApprove: false,
        plan: plan as 'starter' | 'growth' | 'business' | 'enterprise' | undefined,
        assetLimit,
        memberLimit,
        isInternal,
      },
      members: [],
      departments: [],
      checklistTemplates: [],
      checklistTemplateItems: [],
      checklistInstances: [],
      checklistTasks: [],
      approvalRequests: [],
      approvalSteps: [],
      approvalEvents: [],
      assetAssignments: [],
      employeeAccounts: [],
      assets: [],
      shadowIts: [],
      scanRules: [],
      vulnerabilities: [],
      offboardingTemplates: [],
      offboardings: [],
      soaControls: [],
      selfCheckQuestions: [],
      opsReports: [],
      complianceItems: [],
      auditLogs: [],
      issuedDocuments: [],
      periodRecords: [],
      designPartners: [],
      businessPlan: {
        pricingTiers: [],
        financialYears: [],
        monthlyChurnPct: 0,
        targetPilotConversionPct: 0,
        lastCalibratedAt: new Date().toISOString(),
        calibrationSourceNote: '신규 테넌트 초기값',
      },
    };
    registerTenantState(id, db, false);
    res.json({ id, message: '테넌트가 생성되었습니다.' });
  });

  app.post('/api/admin/tenants/:id/activate', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'TENANT_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }
    const state = activateTenant(req.params.id);
    if (!state) {
      res.status(404).json({ code: 'TENANT_NOT_FOUND', message: '테넌트를 찾을 수 없습니다.' });
      return;
    }
    // P0 (S3) 활성 인스턴스 바인딩: 모듈 레벨 db를 고객 테넌트 상태로 재바인드한다.
    // 이후 모든 라우트가 이 인스턴스의 데이터를 취급하며, 세션 토큰은 tenantId로 바인드되어
    // 다른 테넌트 인스턴스에서 재사용될 수 없다(S2). 전환 사실은 감사 로그에 기록된다.
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '테넌트활성전환',
      `활성 인스턴스를 테넌트 [${state.tenant.id} ${state.tenant.name}]로 전환`
    );
    saveDatabase(db);
    db = state;
    res.json({ id: state.tenant.id, activated: true });
  });

  app.put('/api/admin/tenants/:id', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'TENANT_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }
    const state = getTenantState(req.params.id);
    if (!state) {
      res.status(404).json({ code: 'TENANT_NOT_FOUND', message: '테넌트를 찾을 수 없습니다.' });
      return;
    }
    const { name, plan, assetLimit, memberLimit, isInternal } = req.body ?? {};
    const changed: string[] = [];
    if (name !== undefined) { state.tenant.name = name; changed.push('이름'); }
    if (plan !== undefined) { state.tenant.plan = plan as 'starter' | 'growth' | 'business' | 'enterprise'; changed.push('플랜'); }
    if (assetLimit !== undefined) { state.tenant.assetLimit = assetLimit; changed.push('자산한도'); }
    if (memberLimit !== undefined) { state.tenant.memberLimit = memberLimit; changed.push('멤버한도'); }
    if (typeof isInternal === 'boolean') { state.tenant.isInternal = isInternal; changed.push('내부플래그'); }
    if (changed.length > 0) {
      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '테넌트설정변경',
        `테넌트 [${state.tenant.id}] 설정 변경: ${changed.join(', ')}`
      );
      persistTenantState(state); // (S4) 변경 사항 영속화 — 재기동에도 유지된다
    }
    res.json({ id: state.tenant.id, name: state.tenant.name, plan: state.tenant.plan });
  });

  app.put('/api/admin/tenants/:id/password', safeRequireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'TENANT_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }
    const state = getTenantState(req.params.id);
    if (!state) {
      res.status(404).json({ code: 'TENANT_NOT_FOUND', message: '테넌트를 찾을 수 없습니다.' });
      return;
    }
    const { password } = req.body ?? {};
    if (!password || typeof password !== 'string' || password.length < 12) {
      res.status(400).json({ code: 'WEAK_PASSWORD', message: '12자 이상의 비밀번호를 입력해 주세요.' });
      return;
    }
    // bcrypt는 의도적으로 느리므로 한 번만 해시해 전체 멤버에 적용한다.
    const bulkHash = hashPassword(password);
    // Prisma 경로: 해당 테넌트 소속으로 DB에 존재하는 계정을 먼저 일괄 갱신·세션 폐기한다.
    if (isPrismaEnabled()) {
      try {
        await updateAuthPasswordsForMembers(state.members.map((m) => m.id), bulkHash);
      } catch (err) {
        console.error('[SecuFlow] 일괄 비밀번호 재발급 저장 실패:', err);
        res.status(503).json({
          code: 'STATE_WRITE_FAILED',
          message: '비밀번호를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
        });
        return;
      }
    }
    for (const m of state.members) {
      m.passwordHash = bulkHash;
      // 일괄 재발급 비밀번호도 임시 자격증명 — 각 사용자가 내설정에서 교체해야 한다.
      m.mustChangePassword = true;
      m.tokenVersion = (m.tokenVersion ?? 0) + 1; // 비밀번호 재발급 시 기존 세션을 함께 폐기한다
    }
    // (S1·S6) 일괄 비밀번호 변경은 민감 작업 — 누가·언제·몇 명에게 했는지 감사 로그에 기록한다.
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '일괄비밀번호변경',
      `테넌트 [${state.tenant.id}] 전체 멤버(${state.members.length}명) 비밀번호 일괄 변경`
    );
    saveDatabase(state);
    res.json({ id: state.tenant.id, message: '회원 비밀번호가 일괄 변경되었습니다.' });
  });

  app.delete('/api/admin/tenants/:id', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'TENANT_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }
    const state = deleteTenantState(req.params.id);
    if (!state) {
      res.status(404).json({ code: 'TENANT_NOT_FOUND', message: '테넌트를 찾을 수 없습니다.' });
      return;
    }
    res.json({ id: state.tenant.id, message: '테넌트가 삭제되었습니다.' });
  });

  app.put('/api/selfcheck', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'SOA_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    if (req.body?.reset === true) {
      for (const q of db.selfCheckQuestions) {
        q.answer = 'PARTIAL';
      }
      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '자가진단초기화',
        'ISMS-P 사전 자가진단 응답 전체 초기화'
      );
      saveDatabase(db);
      res.json({ workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
      return;
    }

    const questionId =
      typeof req.body?.questionId === 'string' ? req.body.questionId : '';
    const answer = req.body?.answer as SelfCheckAnswer;
    const q = db.selfCheckQuestions.find((item) => item.id === questionId);
    if (!q || !['YES', 'PARTIAL', 'NO'].includes(answer)) {
      res.status(400).json({ code: 'INVALID_ANSWER', message: '유효하지 않은 진단 응답입니다.' });
      return;
    }
    q.answer = answer;
    saveDatabase(db);
    res.json({ question: q, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.post('/api/selfcheck/apply', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'SOA_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const updatedCodes: string[] = [];
    const answerToSoaStatus: Record<SelfCheckAnswer, SoaStatus> = {
      YES: '이행완료',
      PARTIAL: '부분이행',
      NO: '미이행',
    };

    for (const q of db.selfCheckQuestions) {
      const targetStatus = answerToSoaStatus[q.answer];
      for (const code of q.mappedControlCodes) {
        const ctrl = db.soaControls.find((c) => c.code === code);
        if (ctrl && ctrl.status !== targetStatus) {
          ctrl.status = targetStatus;
          updatedCodes.push(`${code}→${targetStatus}`);
        }
      }
    }

    const stats = calculateSelfCheckStats(db.selfCheckQuestions);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '자가진단반영',
      `사전 자가진단(${stats.pct}%) 결과를 SoA 통제항목에 실제 반영 (${
        updatedCodes.length > 0 ? updatedCodes.join(', ') : '변경 없음'
      })`
    );
    saveDatabase(db);
    res.json({
      updatedCodes,
      stats,
      workspace: buildWorkspaceSnapshot(db, actor.rbacRole),
    });
  });

  // Admin CRUD: Scan Rules & Scripts
  app.post('/api/admin/scan-rules', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const codePrefix =
      typeof req.body?.codePrefix === 'string'
        ? req.body.codePrefix.trim().toUpperCase()
        : '';
    const domain = req.body?.domain as VulnDomain;
    const categories = Array.isArray(req.body?.categories)
      ? (req.body.categories as AssetCategory[])
      : [];
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const guide = typeof req.body?.guide === 'string' ? req.body.guide.trim() : '';
    const severity = req.body?.severity as CiaGrade;
    const scriptLanguage = req.body?.scriptLanguage as ScanScriptLanguage;
    const scriptBody =
      typeof req.body?.scriptBody === 'string' ? req.body.scriptBody.trim() : '';
    const enabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : true;

    const validDomains: VulnDomain[] = ['서버/OS', '네트워크/방화벽', '클라우드/SaaS', '웹/DB'];
    const validCats: AssetCategory[] = [
      '하드웨어',
      '클라우드/SaaS',
      '소프트웨어',
      '네트워크/보안',
      '문서/데이터',
    ];
    const validLangs: ScanScriptLanguage[] = ['Bash', 'PowerShell', 'Python', 'CLI / API'];
    const filteredCats = categories.filter((c) => validCats.includes(c));

    if (
      !codePrefix ||
      !validDomains.includes(domain) ||
      filteredCats.length === 0 ||
      !title ||
      !guide ||
      !['상', '중', '하'].includes(severity) ||
      !validLangs.includes(scriptLanguage) ||
      !scriptBody
    ) {
      res.status(400).json({
        code: 'INVALID_SCAN_RULE',
        message: '접두코드, 영역, 대상 자산분류(1개 이상), 점검항목명, 기준, 심각도, 스크립트 언어 및 본문을 모두 입력해 주세요.',
      });
      return;
    }

    const maxRuleNum = db.scanRules.reduce((max, r) => {
      const m = r.id.match(/(\d+)$/);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);
    const rule: ScanRule = {
      id: `RULE-${String(maxRuleNum + 1).padStart(2, '0')}`,
      codePrefix,
      domain,
      categories: filteredCats,
      title,
      guide,
      severity,
      scriptLanguage,
      scriptBody,
      enabled,
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    db.scanRules.unshift(rule);

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '점검스크립트추가',
      `진단 규칙 [${rule.id} / ${rule.codePrefix}] 추가 (${rule.scriptLanguage}): ${rule.title}`
    );
    saveDatabase(db);
    res.status(201).json({ rule, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.put('/api/admin/scan-rules/:id', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const rule = db.scanRules.find((r) => r.id === req.params.id);
    if (!rule) {
      res.status(404).json({ code: 'NOT_FOUND', message: '점검 규칙을 찾을 수 없습니다.' });
      return;
    }

    const validDomains: VulnDomain[] = ['서버/OS', '네트워크/방화벽', '클라우드/SaaS', '웹/DB'];
    const validCats: AssetCategory[] = [
      '하드웨어',
      '클라우드/SaaS',
      '소프트웨어',
      '네트워크/보안',
      '문서/데이터',
    ];
    const validLangs: ScanScriptLanguage[] = ['Bash', 'PowerShell', 'Python', 'CLI / API'];

    if (typeof req.body?.codePrefix === 'string' && req.body.codePrefix.trim()) {
      rule.codePrefix = req.body.codePrefix.trim().toUpperCase();
    }
    if (typeof req.body?.domain === 'string' && validDomains.includes(req.body.domain as VulnDomain)) {
      rule.domain = req.body.domain as VulnDomain;
    }
    if (Array.isArray(req.body?.categories)) {
      const nextCats = (req.body.categories as AssetCategory[]).filter((c) =>
        validCats.includes(c)
      );
      if (nextCats.length > 0) rule.categories = nextCats;
    }
    if (typeof req.body?.title === 'string' && req.body.title.trim()) {
      rule.title = req.body.title.trim();
    }
    if (typeof req.body?.guide === 'string' && req.body.guide.trim()) {
      rule.guide = req.body.guide.trim();
    }
    if (typeof req.body?.severity === 'string' && ['상', '중', '하'].includes(req.body.severity)) {
      rule.severity = req.body.severity as CiaGrade;
    }
    if (
      typeof req.body?.scriptLanguage === 'string' &&
      validLangs.includes(req.body.scriptLanguage as ScanScriptLanguage)
    ) {
      rule.scriptLanguage = req.body.scriptLanguage as ScanScriptLanguage;
    }
    if (typeof req.body?.scriptBody === 'string' && req.body.scriptBody.trim()) {
      rule.scriptBody = req.body.scriptBody.trim();
    }
    if (typeof req.body?.enabled === 'boolean') {
      rule.enabled = req.body.enabled;
    }
    rule.updatedAt = new Date().toISOString().slice(0, 10);

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '점검스크립트수정',
      `진단 규칙 [${rule.id}] 수정 (${rule.enabled ? '활성' : '비활성'}): ${rule.title}`
    );
    saveDatabase(db);
    res.json({ rule, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.delete('/api/admin/scan-rules/:id', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const idx = db.scanRules.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ code: 'NOT_FOUND', message: '점검 규칙을 찾을 수 없습니다.' });
      return;
    }
    const [removed] = db.scanRules.splice(idx, 1);

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '점검스크립트삭제',
      `진단 규칙 [${removed.id} / ${removed.codePrefix}] 삭제: ${removed.title}`
    );
    saveDatabase(db);
    res.json({ workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  // Admin CRUD: Self-Check Checklist Questions
  app.post(
    '/api/admin/selfcheck-questions',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const domain = typeof req.body?.domain === 'string' ? req.body.domain.trim() : '';
      const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
      const mappedControlCodes = Array.isArray(req.body?.mappedControlCodes)
        ? (req.body.mappedControlCodes as string[]).map((c) => c.trim()).filter(Boolean)
        : [];

      if (!domain || !question || mappedControlCodes.length === 0) {
        res.status(400).json({
          code: 'INVALID_QUESTION',
          message: '진단 영역, 점검 문항 내용, 매핑 통제번호(1개 이상)를 모두 입력해 주세요.',
        });
        return;
      }

      const maxNum = db.selfCheckQuestions.reduce((max, q) => {
        const m = q.id.match(/(\d+)$/);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 0);
      const item: SelfCheckQuestion = {
        id: `SC-${String(maxNum + 1).padStart(2, '0')}`,
        domain,
        question,
        answer: 'PARTIAL',
        mappedControlCodes,
      };
      db.selfCheckQuestions.push(item);

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '자가진단항목추가',
        `자가진단 점검항목 [${item.id}] 추가 (${item.domain}): ${item.question}`
      );
      saveDatabase(db);
      res.status(201).json({ question: item, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  app.put(
    '/api/admin/selfcheck-questions/:id',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const item = db.selfCheckQuestions.find((q) => q.id === req.params.id);
      if (!item) {
        res.status(404).json({ code: 'NOT_FOUND', message: '자가진단 항목을 찾을 수 없습니다.' });
        return;
      }

      if (typeof req.body?.domain === 'string' && req.body.domain.trim()) {
        item.domain = req.body.domain.trim();
      }
      if (typeof req.body?.question === 'string' && req.body.question.trim()) {
        item.question = req.body.question.trim();
      }
      if (Array.isArray(req.body?.mappedControlCodes)) {
        const codes = (req.body.mappedControlCodes as string[])
          .map((c) => c.trim())
          .filter(Boolean);
        if (codes.length > 0) item.mappedControlCodes = codes;
      }

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '자가진단항목수정',
        `자가진단 점검항목 [${item.id}] 수정: ${item.question}`
      );
      saveDatabase(db);
      res.json({ question: item, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  app.delete(
    '/api/admin/selfcheck-questions/:id',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const idx = db.selfCheckQuestions.findIndex((q) => q.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ code: 'NOT_FOUND', message: '자가진단 항목을 찾을 수 없습니다.' });
        return;
      }
      const [removed] = db.selfCheckQuestions.splice(idx, 1);

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '자가진단항목삭제',
        `자가진단 점검항목 [${removed.id}] 삭제: ${removed.question}`
      );
      saveDatabase(db);
      res.json({ workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  // Admin CRUD: Offboarding Checklist Templates
  app.post(
    '/api/admin/offboarding-templates',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const type = req.body?.type as TaskType;
      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const description =
        typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const enabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : true;

      const validTypes: TaskType[] = [
        'ACCOUNT_REVOKE',
        'ASSET_RETURN',
        'HANDOVER',
        'NDA_SIGN',
      ];
      if (!validTypes.includes(type) || !title) {
        res.status(400).json({
          code: 'INVALID_TEMPLATE',
          message: '체크리스트 유형과 항목 제목을 입력해 주세요.',
        });
        return;
      }

      const maxNum = db.offboardingTemplates.reduce((max, t) => {
        const m = t.id.match(/(\d+)$/);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 0);
      const tpl: OffboardingTemplateItem = {
        id: `TPL-${String(maxNum + 1).padStart(2, '0')}`,
        type,
        title,
        description: description || '퇴직 시 필수 확인 보안 절차',
        enabled,
      };
      db.offboardingTemplates.push(tpl);

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '퇴직템플릿추가',
        `퇴직 기본 체크리스트 [${tpl.id}] 추가: ${tpl.title}`
      );
      saveDatabase(db);
      res.status(201).json({ template: tpl, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  app.put(
    '/api/admin/offboarding-templates/:id',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const tpl = db.offboardingTemplates.find((t) => t.id === req.params.id);
      if (!tpl) {
        res.status(404).json({ code: 'NOT_FOUND', message: '퇴직 템플릿을 찾을 수 없습니다.' });
        return;
      }

      const validTypes: TaskType[] = [
        'ACCOUNT_REVOKE',
        'ASSET_RETURN',
        'HANDOVER',
        'NDA_SIGN',
      ];
      if (typeof req.body?.type === 'string' && validTypes.includes(req.body.type as TaskType)) {
        tpl.type = req.body.type as TaskType;
      }
      if (typeof req.body?.title === 'string' && req.body.title.trim()) {
        tpl.title = req.body.title.trim();
      }
      if (typeof req.body?.description === 'string') {
        tpl.description = req.body.description.trim();
      }
      if (typeof req.body?.enabled === 'boolean') {
        tpl.enabled = req.body.enabled;
      }

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '퇴직템플릿수정',
        `퇴직 기본 체크리스트 [${tpl.id}] 수정 (${tpl.enabled ? '활성' : '비활성'}): ${tpl.title}`
      );
      saveDatabase(db);
      res.json({ template: tpl, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  app.delete(
    '/api/admin/offboarding-templates/:id',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const idx = db.offboardingTemplates.findIndex((t) => t.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ code: 'NOT_FOUND', message: '퇴직 템플릿을 찾을 수 없습니다.' });
        return;
      }
      const [removed] = db.offboardingTemplates.splice(idx, 1);

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '퇴직템플릿삭제',
        `퇴직 기본 체크리스트 [${removed.id}] 삭제: ${removed.title}`
      );
      saveDatabase(db);
      res.json({ workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  // Period Statistics Target & Review Management
  app.put(
    '/api/stats/period/:periodId',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'PERIOD_STATS_WRITE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const record = db.periodRecords.find(
        (p) => p.periodId === req.params.periodId
      );
      if (!record) {
        res.status(404).json({ code: 'NOT_FOUND', message: '해당 기간 통계 레코드를 찾을 수 없습니다.' });
        return;
      }

      const targetReadiness = Number(req.body?.targetReadinessPct);
      const targetMaxRisk = Number(req.body?.targetMaxRiskScore);
      if (
        Number.isFinite(targetReadiness) &&
        targetReadiness >= 30 &&
        targetReadiness <= 100
      ) {
        record.targetReadinessPct = Math.round(targetReadiness);
      }
      if (
        Number.isFinite(targetMaxRisk) &&
        targetMaxRisk >= 4 &&
        targetMaxRisk <= 20
      ) {
        record.targetMaxRiskScore = Number(targetMaxRisk.toFixed(1));
      }
      if (typeof req.body?.reviewNote === 'string') {
        record.reviewNote = req.body.reviewNote.trim();
      }
      if (typeof req.body?.closed === 'boolean') {
        record.closed = req.body.closed;
        if (record.closed) {
          record.closedBy = `${actor.name} (${actor.dept})`;
          record.closedAt = new Date().toISOString();
        } else {
          record.closedBy = undefined;
          record.closedAt = undefined;
        }
      }

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '기간통계관리',
        `${record.label} 보안 통계 목표(준비율 ${record.targetReadinessPct}%, 위험도 ${record.targetMaxRiskScore}점) 및 ${
          record.closed ? '정기 결산 확정' : '검토 의견 갱신'
        }`
      );
      saveDatabase(db);
      res.json({ record, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  // Operational Reports (Upload -> Observe -> Organize -> Report)
  app.post('/api/ops-reports', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'OPS_WRITE')) {
      sendForbidden(res, 'Owner, 보안관리자 또는 자산담당자');
      return;
    }

    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 180) : '';
    const rawInput =
      typeof req.body?.rawInput === 'string' ? req.body.rawInput.trim().slice(0, 50000) : '';
    if (!title || !rawInput) {
      res.status(400).json({
        code: 'INVALID_OPS_REPORT',
        message: '제목과 운영현황 내용(또는 업로드 원문)을 입력해 주세요.',
      });
      return;
    }

    const validCategories: OpsCategory[] = [
      '정기운영점검',
      '침해·이상징후',
      '개인정보·법무',
      '변경·접근통제',
      'AI·섀도우IT',
    ];
    const category: OpsCategory = validCategories.includes(req.body?.category as OpsCategory)
      ? (req.body.category as OpsCategory)
      : '정기운영점검';

    const validStages: OpsStage[] = ['접수됨', '관찰중', '정리완료', '보고완료'];
    let stage: OpsStage = validStages.includes(req.body?.stage as OpsStage)
      ? (req.body.stage as OpsStage)
      : '접수됨';
    if (stage === '보고완료' && !canPerform(actor.rbacRole, 'OPS_APPROVE')) {
      stage = '정리완료';
    }

    const validGrades: CiaGrade[] = ['상', '중', '하'];
    const severity: CiaGrade = validGrades.includes(req.body?.severity as CiaGrade)
      ? (req.body.severity as CiaGrade)
      : '중';

    const validSources = ['직접작성', '파일업로드', 'AI생성보고서'] as const;
    const sourceType = validSources.includes(req.body?.sourceType)
      ? req.body.sourceType
      : '직접작성';

    const now = new Date().toISOString();
    const validAssetSet = new Set(db.assets.map((a) => a.id));
    const mappedAssetIds = Array.isArray(req.body?.mappedAssetIds)
      ? req.body.mappedAssetIds.filter(
          (id: unknown): id is string => typeof id === 'string' && validAssetSet.has(id)
        )
      : [];
    const mappedLaws = Array.isArray(req.body?.mappedLaws)
      ? req.body.mappedLaws
          .filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
          .slice(0, 6)
      : [];
    const actionItems = Array.isArray(req.body?.actionItems)
      ? req.body.actionItems
          .filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
          .slice(0, 10)
      : [];

    const seq = db.opsReports.length + 1;
    const report = {
      id: `OPS-2026-${String(seq).padStart(3, '0')}-${Date.now().toString().slice(-3)}`,
      title,
      category,
      stage,
      severity,
      reporterId: actor.id,
      dept: actor.dept,
      rawInput,
      sourceType,
      sourceFileName:
        typeof req.body?.sourceFileName === 'string'
          ? req.body.sourceFileName.trim().slice(0, 120)
          : undefined,
      cleanedSummary:
        typeof req.body?.cleanedSummary === 'string' && req.body.cleanedSummary.trim()
          ? req.body.cleanedSummary.trim().slice(0, 4000)
          : rawInput.slice(0, 320),
      observationNote:
        typeof req.body?.observationNote === 'string'
          ? req.body.observationNote.trim().slice(0, 4000)
          : '',
      actionItems,
      mappedAssetIds,
      mappedLaws,
      aiAssisted: Boolean(req.body?.aiAssisted),
      createdAt: now,
      updatedAt: now,
      reportedAt: stage === '보고완료' ? now : undefined,
    };

    db.opsReports.unshift(report);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '운영현황등록',
      `[${report.id}] ${report.category} · ${report.stage} (${report.severity}): ${report.title}`
    );
    saveDatabase(db);
    res.status(201).json({ report, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.patch(
    '/api/ops-reports/:id',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      const report = db.opsReports.find((r) => r.id === req.params.id);
      if (!report) {
        res.status(404).json({ code: 'NOT_FOUND', message: '운영현황 보고 항목을 찾을 수 없습니다.' });
        return;
      }

      const isCreator = report.reporterId === actor.id;
      if (
        !canPerform(actor.rbacRole, 'OPS_APPROVE') &&
        !(canPerform(actor.rbacRole, 'OPS_WRITE') && isCreator)
      ) {
        sendForbidden(res, 'Owner, 보안관리자 또는 작성자');
        return;
      }

      const validStages: OpsStage[] = ['접수됨', '관찰중', '정리완료', '보고완료'];
      if (typeof req.body?.stage === 'string' && validStages.includes(req.body.stage as OpsStage)) {
        if (req.body.stage === '보고완료' && !canPerform(actor.rbacRole, 'OPS_APPROVE')) {
          sendForbidden(res, 'Owner 또는 보안관리자 (최종 보고 확정)');
          return;
        }
        report.stage = req.body.stage as OpsStage;
        if (report.stage === '보고완료' && !report.reportedAt) {
          report.reportedAt = new Date().toISOString();
        }
      }

      const validCategories: OpsCategory[] = [
        '정기운영점검',
        '침해·이상징후',
        '개인정보·법무',
        '변경·접근통제',
        'AI·섀도우IT',
      ];
      if (
        typeof req.body?.category === 'string' &&
        validCategories.includes(req.body.category as OpsCategory)
      ) {
        report.category = req.body.category as OpsCategory;
      }

      const validGrades: CiaGrade[] = ['상', '중', '하'];
      if (
        typeof req.body?.severity === 'string' &&
        validGrades.includes(req.body.severity as CiaGrade)
      ) {
        report.severity = req.body.severity as CiaGrade;
      }

      if (typeof req.body?.title === 'string' && req.body.title.trim()) {
        report.title = req.body.title.trim().slice(0, 180);
      }
      if (typeof req.body?.cleanedSummary === 'string') {
        report.cleanedSummary = req.body.cleanedSummary.trim().slice(0, 4000);
      }
      if (typeof req.body?.observationNote === 'string') {
        report.observationNote = req.body.observationNote.trim().slice(0, 4000);
      }
      if (Array.isArray(req.body?.actionItems)) {
        report.actionItems = req.body.actionItems
          .filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
          .slice(0, 10);
      }
      if (Array.isArray(req.body?.mappedLaws)) {
        report.mappedLaws = req.body.mappedLaws
          .filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
          .slice(0, 6);
      }
      if (Array.isArray(req.body?.mappedAssetIds)) {
        const validAssetSet = new Set(db.assets.map((a) => a.id));
        report.mappedAssetIds = req.body.mappedAssetIds.filter(
          (id: unknown): id is string => typeof id === 'string' && validAssetSet.has(id)
        );
      }
      if (typeof req.body?.aiAssisted === 'boolean') {
        report.aiAssisted = req.body.aiAssisted;
      }

      report.updatedAt = new Date().toISOString();
      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '운영현황갱신',
        `[${report.id}] 상태=${report.stage}, 심각도=${report.severity}: ${report.title}`
      );
      saveDatabase(db);
      res.json({ report, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  app.delete(
    '/api/ops-reports/:id',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      const idx = db.opsReports.findIndex((r) => r.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ code: 'NOT_FOUND', message: '운영현황 보고 항목을 찾을 수 없습니다.' });
        return;
      }
      const target = db.opsReports[idx];
      if (!canPerform(actor.rbacRole, 'OPS_APPROVE') && target.reporterId !== actor.id) {
        sendForbidden(res, 'Owner, 보안관리자 또는 작성자');
        return;
      }
      db.opsReports.splice(idx, 1);
      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '운영현황삭제',
        `[${target.id}] 운영현황 항목 삭제: ${target.title}`
      );
      saveDatabase(db);
      res.json({ workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  // Korean Legal Compliance Obligations
  app.post('/api/compliance', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'COMPLIANCE_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const validLaws: ComplianceLaw[] = [
      '개인정보보호법',
      '정보통신망법',
      'AI 기본법',
      'ISMS-P · 기타',
    ];
    const law: ComplianceLaw = validLaws.includes(req.body?.law as ComplianceLaw)
      ? (req.body.law as ComplianceLaw)
      : '개인정보보호법';

    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 180) : '';
    const article =
      typeof req.body?.article === 'string' ? req.body.article.trim().slice(0, 100) : '';
    const requirement =
      typeof req.body?.requirement === 'string' ? req.body.requirement.trim().slice(0, 1000) : '';
    if (!title || !requirement) {
      res.status(400).json({
        code: 'INVALID_COMPLIANCE',
        message: '법규 의무 제목과 세부 이행 요건을 입력해 주세요.',
      });
      return;
    }

    const validStatuses: ComplianceStatus[] = ['준수', '보완필요', '미준수', '해당없음'];
    const status: ComplianceStatus = validStatuses.includes(
      req.body?.status as ComplianceStatus
    )
      ? (req.body.status as ComplianceStatus)
      : '보완필요';

    const item = {
      id: `LAW-CUSTOM-${Date.now().toString().slice(-4)}`,
      law,
      article: article || '내부 준수 요건',
      title,
      deadlineOrCycle:
        typeof req.body?.deadlineOrCycle === 'string' && req.body.deadlineOrCycle.trim()
          ? req.body.deadlineOrCycle.trim().slice(0, 100)
          : '상시 점검',
      requirement,
      penaltySummary:
        typeof req.body?.penaltySummary === 'string' && req.body.penaltySummary.trim()
          ? req.body.penaltySummary.trim().slice(0, 300)
          : '내규 및 관계 법령에 따른 시정명령·과태료 리스크',
      status,
      ownerId:
        typeof req.body?.ownerId === 'string' &&
        db.members.some((m) => m.id === req.body.ownerId)
          ? req.body.ownerId
          : actor.id,
      evidenceNote:
        typeof req.body?.evidenceNote === 'string'
          ? req.body.evidenceNote.trim().slice(0, 500)
          : '',
      mappedSoaCodes: Array.isArray(req.body?.mappedSoaCodes)
        ? req.body.mappedSoaCodes
            .filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
            .slice(0, 6)
        : [],
      lastReviewedAt: new Date().toISOString().slice(0, 10),
    };

    db.complianceItems.unshift(item);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '법규의무추가',
      `[${item.id}] ${item.law} (${item.article}) 추가: ${item.title}`
    );
    saveDatabase(db);
    res.status(201).json({ item, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.patch(
    '/api/compliance/:id',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'COMPLIANCE_WRITE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const item = db.complianceItems.find((c) => c.id === req.params.id);
      if (!item) {
        res.status(404).json({ code: 'NOT_FOUND', message: '법규 컴플라이언스 항목을 찾을 수 없습니다.' });
        return;
      }

      const validStatuses: ComplianceStatus[] = ['준수', '보완필요', '미준수', '해당없음'];
      if (
        typeof req.body?.status === 'string' &&
        validStatuses.includes(req.body.status as ComplianceStatus)
      ) {
        item.status = req.body.status as ComplianceStatus;
      }
      if (typeof req.body?.evidenceNote === 'string') {
        item.evidenceNote = req.body.evidenceNote.trim().slice(0, 800);
      }
      if (req.body?.ownerId === null || typeof req.body?.ownerId === 'string') {
        item.ownerId =
          req.body.ownerId && db.members.some((m) => m.id === req.body.ownerId)
            ? req.body.ownerId
            : null;
      }
      item.lastReviewedAt = new Date().toISOString().slice(0, 10);

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '법규준수갱신',
        `[${item.id}] ${item.law} 상태=${item.status}: ${item.title}`
      );
      saveDatabase(db);
      res.json({ item, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  // Server-Side AI Native Proxy Routes (Gemini 4 Hydrogen)
  app.post(
    '/api/ai/copilot',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'AI_USE')) {
        sendForbidden(res, '인증된 워크스페이스 사용자');
        return;
      }
      const question =
        typeof req.body?.question === 'string' ? req.body.question.trim() : '';
      if (!question) {
        res.status(400).json({ code: 'INVALID_QUESTION', message: '질문 내용을 입력해 주세요.' });
        return;
      }
      const history = Array.isArray(req.body?.history)
        ? req.body.history.filter(
            (h: unknown): h is { role: 'user' | 'assistant'; content: string } =>
              Boolean(h) &&
              typeof (h as { content?: unknown }).content === 'string' &&
              ((h as { role?: unknown }).role === 'user' ||
                (h as { role?: unknown }).role === 'assistant')
          )
        : [];

      try {
        const snapshot = buildWorkspaceSnapshot(db, actor.rbacRole);
        const result = await runAiCopilot(snapshot, question, history);
        res.json(result);
      } catch (err) {
        if (err instanceof AiServiceError) {
          res.status(err.status).json({ code: err.code, message: err.message });
          return;
        }
        res.status(502).json({
          code: 'AI_ERROR',
          message: err instanceof Error ? err.message : 'AI 코파일럿 호출에 실패했습니다.',
        });
      }
    }
  );

  app.post(
    '/api/ai/triage-ops',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'OPS_WRITE')) {
        sendForbidden(res, 'Owner, 보안관리자 또는 자산담당자');
        return;
      }
      const rawText =
        typeof req.body?.rawText === 'string' ? req.body.rawText.trim() : '';
      if (!rawText) {
        res.status(400).json({
          code: 'INVALID_RAW_TEXT',
          message: 'AI로 분석·정리할 운영현황 텍스트 또는 파일 본문을 입력해 주세요.',
        });
        return;
      }
      const titleHint =
        typeof req.body?.titleHint === 'string' ? req.body.titleHint.trim() : undefined;

      try {
        const snapshot = buildWorkspaceSnapshot(db, actor.rbacRole);
        const result = await runAiTriageOps(snapshot, rawText, titleHint);
        res.json(result);
      } catch (err) {
        if (err instanceof AiServiceError) {
          res.status(err.status).json({ code: err.code, message: err.message });
          return;
        }
        res.status(502).json({
          code: 'AI_ERROR',
          message: err instanceof Error ? err.message : 'AI 운영현황 자동 정리에 실패했습니다.',
        });
      }
    }
  );

  app.post(
    '/api/ai/generate-report',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'OPS_WRITE')) {
        sendForbidden(res, 'Owner, 보안관리자 또는 자산담당자');
        return;
      }
      const periodLabel =
        typeof req.body?.periodLabel === 'string' && req.body.periodLabel.trim()
          ? req.body.periodLabel.trim()
          : '2026년 현재 기준';
      const focusNotes =
        typeof req.body?.focusNotes === 'string' ? req.body.focusNotes.trim() : undefined;

      try {
        const snapshot = buildWorkspaceSnapshot(db, actor.rbacRole);
        const result = await runAiExecutiveReport(snapshot, periodLabel, focusNotes);
        res.json(result);
      } catch (err) {
        if (err instanceof AiServiceError) {
          res.status(err.status).json({ code: err.code, message: err.message });
          return;
        }
        res.status(502).json({
          code: 'AI_ERROR',
          message: err instanceof Error ? err.message : 'AI 경영진 보고서 생성에 실패했습니다.',
        });
      }
    }
  );

  app.post(
    '/api/ai/compliance-review',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'AI_USE')) {
        sendForbidden(res, '인증된 워크스페이스 사용자');
        return;
      }
      const complianceId =
        typeof req.body?.complianceId === 'string' ? req.body.complianceId.trim() : '';
      const item = db.complianceItems.find((c) => c.id === complianceId);
      if (!item) {
        res.status(404).json({ code: 'NOT_FOUND', message: '법규 의무 항목을 찾을 수 없습니다.' });
        return;
      }
      const scenarioNote =
        typeof req.body?.scenarioNote === 'string' ? req.body.scenarioNote.trim() : undefined;

      try {
        const snapshot = buildWorkspaceSnapshot(db, actor.rbacRole);
        const result = await runAiComplianceReview(snapshot, item, scenarioNote);
        res.json(result);
      } catch (err) {
        if (err instanceof AiServiceError) {
          res.status(err.status).json({ code: err.code, message: err.message });
          return;
        }
        res.status(502).json({
          code: 'AI_ERROR',
          message: err instanceof Error ? err.message : 'AI 법규 적정성 진단에 실패했습니다.',
        });
      }
    }
  );

  // Appendix 3: MVP A5~A7 Core Verification, Design Partners (5+), and C5/C9 Business Calibration
  app.post('/api/sprint/verify-core', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    const now = new Date().toISOString();

    // A5 check: Risk Formula determinism with live tenant config
    const sampleHighAsset = {
      id: 'TEST-A5-1',
      category: '클라우드/SaaS' as const,
      name: '검증용 핵심 DB',
      serial: 'T-01',
      location: '클라우드',
      ownerId: null,
      cia: '상' as const,
      status: '운용중' as const,
      acquiredAt: '2026-12-01',
      threat: db.tenant.defaultThreat,
      treatment: '위험감소' as const,
      mappedControl: '1.2.3',
    };
    const sampleHighVulns = [
      {
        id: 'TV-1',
        domain: '클라우드/SaaS' as const,
        assetId: 'TEST-A5-1',
        title: '검증용 고위험 취약점',
        guide: '-',
        severity: '상' as const,
        status: '미조치' as const,
        detectedAt: '2026-12-01',
      },
    ];
    const highEval = calculateAssetRisk(sampleHighAsset, sampleHighVulns, db.tenant);
    const pendingAssetEval = calculateAssetRisk(
      { ...sampleHighAsset, id: 'TEST-A5-2', cia: '중', status: '반납대기', threat: 2 },
      [],
      db.tenant
    );
    const liveUnacceptable = db.assets.filter(
      (a) => calculateAssetRisk(a, db.vulnerabilities, db.tenant).isUnacceptable
    ).length;
    const a5Pass =
      highEval.riskScore === 3 * db.tenant.defaultThreat * 3 &&
      pendingAssetEval.vulnScore === 2 &&
      pendingAssetEval.riskScore === 2 * 2 * 2;

    // A6 check: Live SHA-256 audit chain + synthetic tamper detection
    const liveChain = verifyAuditChain(db.auditLogs);
    const clonedLogs = db.auditLogs.map((l) => ({ ...l }));
    let tamperDetectedAt: number | undefined;
    if (clonedLogs.length > 0) {
      clonedLogs[0].detail = `${clonedLogs[0].detail} [TAMPER_TEST]`;
      const tamperedCheck = verifyAuditChain(clonedLogs);
      if (!tamperedCheck.ok) {
        tamperDetectedAt = tamperedCheck.brokenAt;
      }
    }
    const a6Pass = liveChain.ok && (db.auditLogs.length === 0 || tamperDetectedAt !== undefined);

    // A7 check: Offboarding server approval gate & blockedAttempts tracking
    const blockedCases = db.offboardings.filter((o) =>
      o.tasks.some((t) => !t.completed)
    );
    const totalBlockedAttempts = db.offboardings.reduce(
      (acc, o) => acc + (o.blockedAttempts ?? 0),
      0
    );
    const blockLogsCount = db.auditLogs.filter((l) => l.type === '퇴직승인차단').length;
    const completedCasesValid = db.offboardings
      .filter((o) => o.status === '승인완료')
      .every((o) => o.tasks.every((t) => t.completed));
    const a7Pass = completedCasesValid && blockedCases.every((o) => o.status !== '승인완료');

    const checks: CoreSprintCheckItem[] = [
      {
        id: 'A5',
        codeTitle: 'A5 · 위험 산식 설정화 (자산가치 × 위협 × 취약성 > DoA)',
        summary: a5Pass
          ? `DoA(${db.tenant.doaThreshold}점) · 기본위협(${db.tenant.defaultThreat}) · 고취약점 임계(${db.tenant.highVulnCount}건) 기반 실시간 산출 검증 통과`
          : '위험 산식 검증 오류 감지',
        passed: a5Pass,
        details: [
          `고위험 테스트 자산(CIA 상 × 기본위협 ${db.tenant.defaultThreat} × 취약성 3) = ${highEval.riskScore}점 (${highEval.isUnacceptable ? '수용불가' : '수용가능'})`,
          `반납대기 상태 최소 취약성(2점) 하한 적용 테스트 = ${pendingAssetEval.riskScore}점`,
          `현재 테넌트 전체 ${db.assets.length}개 자산 중 DoA 초과 수용불가 ${liveUnacceptable}건 실시간 식별`,
        ],
        verifiedAt: now,
      },
      {
        id: 'A6',
        codeTitle: 'A6 · SHA-256 감사 로그 해시 체인 (위변조 탐지)',
        summary: a6Pass
          ? `전체 ${liveChain.totalRows}건 해시 체인 정상 · 인메모리 변조 시퀀스(#${tamperDetectedAt ?? 1}) 즉시 탐지 통과`
          : '감사 로그 해시 체인 무결성 오류',
        passed: a6Pass,
        details: [
          `실운영 체인 검증: ok=${String(liveChain.ok)}, 총 ${liveChain.totalRows}행, 최신 해시 ${liveChain.latestHash.slice(0, 16)}...`,
          `변조 시뮬레이션 검증: 1행 변경 시 seq #${tamperDetectedAt ?? '-'}에서 SHA-256 불일치 자동 차단`,
        ],
        verifiedAt: now,
      },
      {
        id: 'A7',
        codeTitle: 'A7 · 퇴직 최종 승인 서버 검증 (BR-03 · BR-11 · BR-13)',
        summary: a7Pass
          ? `미완료 통제 시 HTTP 422 차단 + 직무분리(SoD) 정책 검증 통과 (누적 차단 ${totalBlockedAttempts}회)`
          : '퇴직 승인 통제 불일치 감지',
        passed: a7Pass,
        details: [
          `승인완료 건(${db.offboardings.filter((o) => o.status === '승인완료').length}건) 100% 체크리스트 완료 불변조건 충족`,
          `진행/지연 건(${blockedCases.length}건) 최종 승인 잠금 활성 · 누적 서버 차단 ${totalBlockedAttempts}회 · 차단 감사로그 ${blockLogsCount}건`,
          `직무분리(BR-13) 모드: ${db.tenant.allowOwnerSelfApprove ? '등록자 본인승인 허용(데모용)' : '등록자 본인승인 엄격 차단(HTTP 403)'}`,
        ],
        verifiedAt: now,
      },
    ];

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '코어스프린트검증',
      `MVP A5~A7 핵심 로직 실시간 검증 실행: ${
        checks.every((c) => c.passed) ? '전체 통과 (3/3)' : '일부 실패'
      }`
    );
    saveDatabase(db);

    res.json({
      allPassed: checks.every((c) => c.passed),
      verifiedAt: now,
      checks,
      workspace: buildWorkspaceSnapshot(db, actor.rbacRole),
    });
  });

  app.post('/api/partners', safeRequireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'PARTNER_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const companyName =
      typeof req.body?.companyName === 'string' ? req.body.companyName.trim().slice(0, 100) : '';
    const contactRole =
      typeof req.body?.contactRole === 'string' ? req.body.contactRole.trim().slice(0, 80) : '';
    const interviewSummary =
      typeof req.body?.interviewSummary === 'string'
        ? req.body.interviewSummary.trim().slice(0, 1500)
        : '';

    const validSegments: PartnerSegment[] = [
      'IT·SaaS (30~100명)',
      '핀테크·스타트업 (100~300명)',
      '인증 컨설팅 파트너',
      '공공·금융 협력사',
    ];
    const segment: PartnerSegment = validSegments.includes(req.body?.segment as PartnerSegment)
      ? (req.body.segment as PartnerSegment)
      : 'IT·SaaS (30~100명)';

    const validStages: PartnerPilotStage[] = [
      '인터뷰대기',
      '파일럿진행',
      '가치검증완료',
      '유료전환확정',
    ];
    const stage: PartnerPilotStage = validStages.includes(req.body?.stage as PartnerPilotStage)
      ? (req.body.stage as PartnerPilotStage)
      : '파일럿진행';

    const validTiers: PricingTierId[] = ['starter', 'growth', 'business', 'enterprise'];
    const targetTier: PricingTierId = validTiers.includes(req.body?.targetTier as PricingTierId)
      ? (req.body.targetTier as PricingTierId)
      : 'growth';

    if (!companyName || !contactRole) {
      res.status(400).json({
        code: 'INVALID_PARTNER',
        message: '파트너 기업명과 담당자 직책을 입력해 주세요.',
      });
      return;
    }

    const tierCfg = db.businessPlan.pricingTiers.find((t) => t.id === targetTier);
    const baselineTierPriceManwon = tierCfg?.baselinePriceManwon ?? 45;
    const rawWtp = Number(req.body?.wtpMonthlyManwon);
    const wtpMonthlyManwon =
      Number.isFinite(rawWtp) && rawWtp >= 0 ? Math.min(5000, Math.round(rawWtp)) : baselineTierPriceManwon;
    const rawHeadcount = Number(req.body?.headcount);
    const headcount = Number.isFinite(rawHeadcount) && rawHeadcount >= 1 ? Math.round(rawHeadcount) : 50;
    const rawScore = Number(req.body?.valueValidationScore);
    const valueValidationScore = ([1, 2, 3, 4, 5].includes(rawScore) ? rawScore : 4) as
      | 1
      | 2
      | 3
      | 4
      | 5;

    const maxNum = db.designPartners.reduce((max, p) => {
      const m = p.id.match(/(\d+)$/);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);

    const partner: DesignPartner = {
      id: `PRT-${String(maxNum + 1).padStart(2, '0')}`,
      companyName,
      segment,
      headcount,
      contactRole,
      stage,
      targetTier,
      wtpMonthlyManwon,
      baselineTierPriceManwon,
      offboardingCasesTested: Math.max(0, Math.round(Number(req.body?.offboardingCasesTested) || 0)),
      approvalBlocksTriggered: Math.max(
        0,
        Math.round(Number(req.body?.approvalBlocksTriggered) || 0)
      ),
      preventedLeakRisks: Math.max(0, Math.round(Number(req.body?.preventedLeakRisks) || 0)),
      avgTimeSavedHours: Math.max(
        0,
        Number((Number(req.body?.avgTimeSavedHours) || 3.0).toFixed(1))
      ),
      valueValidationScore,
      interviewSummary:
        interviewSummary || '퇴직 승인 차단 기능 데모 및 미회수 계정 예방 효과 인터뷰 진행 중',
      keyObjectionOrRequest:
        typeof req.body?.keyObjectionOrRequest === 'string'
          ? req.body.keyObjectionOrRequest.trim().slice(0, 400)
          : '',
      lastInterviewAt: new Date().toISOString().slice(0, 10),
    };

    // Prisma 경로: 운영사 CRM 원장에 먼저 기록하고, 실패하면 메모리도 바꾸지 않는다.
    if (isPrismaEnabled()) {
      try {
        await upsertDesignPartner(partner);
      } catch (err) {
        console.error('[SecuFlow] 설계 파트너 저장 실패:', err);
        res.status(503).json({ code: 'STATE_WRITE_FAILED', message: '파트너를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.' });
        return;
      }
    }
    db.designPartners.push(partner);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '설계파트너등록',
      `[${partner.id}] ${partner.companyName} (${partner.stage} · WTP 월 ${partner.wtpMonthlyManwon}만 원) 등록`
    );
    saveDatabase(db);
    res.status(201).json({ partner, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.patch('/api/partners/:id', safeRequireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'PARTNER_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const partner = db.designPartners.find((p) => p.id === req.params.id);
    if (!partner) {
      res.status(404).json({ code: 'NOT_FOUND', message: '설계 파트너를 찾을 수 없습니다.' });
      return;
    }
    // Prisma 저장 실패 시 메모리 변경을 되돌리기 위한 스냅샷
    const partnerBefore = { ...partner };

    const validStages: PartnerPilotStage[] = [
      '인터뷰대기',
      '파일럿진행',
      '가치검증완료',
      '유료전환확정',
    ];
    const validTiers: PricingTierId[] = ['starter', 'growth', 'business', 'enterprise'];

    if (typeof req.body?.stage === 'string' && validStages.includes(req.body.stage as PartnerPilotStage)) {
      partner.stage = req.body.stage as PartnerPilotStage;
    }
    if (typeof req.body?.targetTier === 'string' && validTiers.includes(req.body.targetTier as PricingTierId)) {
      partner.targetTier = req.body.targetTier as PricingTierId;
      const tierCfg = db.businessPlan.pricingTiers.find((t) => t.id === partner.targetTier);
      if (tierCfg) partner.baselineTierPriceManwon = tierCfg.baselinePriceManwon;
    }
    if (req.body?.wtpMonthlyManwon !== undefined) {
      const val = Number(req.body.wtpMonthlyManwon);
      if (Number.isFinite(val) && val >= 0) {
        partner.wtpMonthlyManwon = Math.min(5000, Math.round(val));
      }
    }
    if (req.body?.offboardingCasesTested !== undefined) {
      const val = Number(req.body.offboardingCasesTested);
      if (Number.isFinite(val) && val >= 0) partner.offboardingCasesTested = Math.round(val);
    }
    if (req.body?.approvalBlocksTriggered !== undefined) {
      const val = Number(req.body.approvalBlocksTriggered);
      if (Number.isFinite(val) && val >= 0) partner.approvalBlocksTriggered = Math.round(val);
    }
    if (req.body?.preventedLeakRisks !== undefined) {
      const val = Number(req.body.preventedLeakRisks);
      if (Number.isFinite(val) && val >= 0) partner.preventedLeakRisks = Math.round(val);
    }
    if (req.body?.avgTimeSavedHours !== undefined) {
      const val = Number(req.body.avgTimeSavedHours);
      if (Number.isFinite(val) && val >= 0) partner.avgTimeSavedHours = Number(val.toFixed(1));
    }
    if ([1, 2, 3, 4, 5].includes(Number(req.body?.valueValidationScore))) {
      partner.valueValidationScore = Number(req.body.valueValidationScore) as 1 | 2 | 3 | 4 | 5;
    }
    if (typeof req.body?.interviewSummary === 'string') {
      partner.interviewSummary = req.body.interviewSummary.trim().slice(0, 1500);
    }
    if (typeof req.body?.keyObjectionOrRequest === 'string') {
      partner.keyObjectionOrRequest = req.body.keyObjectionOrRequest.trim().slice(0, 400);
    }
    partner.lastInterviewAt = new Date().toISOString().slice(0, 10);

    if (isPrismaEnabled()) {
      try {
        await upsertDesignPartner(partner);
      } catch (err) {
        Object.assign(partner, partnerBefore); // 부분 반영 방지
        console.error('[SecuFlow] 설계 파트너 갱신 실패:', err);
        res.status(503).json({ code: 'STATE_WRITE_FAILED', message: '파트너를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.' });
        return;
      }
    }
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '설계파트너갱신',
      `[${partner.id}] ${partner.companyName} 상태=${partner.stage}, 차단실증=${partner.approvalBlocksTriggered}회, WTP=${partner.wtpMonthlyManwon}만 원`
    );
    saveDatabase(db);
    res.json({ partner, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.delete('/api/partners/:id', safeRequireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'PARTNER_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const idx = db.designPartners.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ code: 'NOT_FOUND', message: '설계 파트너를 찾을 수 없습니다.' });
      return;
    }
    // Prisma 경로: DB 삭제가 성공한 뒤에만 메모리에서 제거한다.
    if (isPrismaEnabled()) {
      try {
        await deleteDesignPartner(db.designPartners[idx].id);
      } catch (err) {
        console.error('[SecuFlow] 설계 파트너 삭제 실패:', err);
        res.status(503).json({ code: 'STATE_WRITE_FAILED', message: '파트너를 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.' });
        return;
      }
    }
    const [removed] = db.designPartners.splice(idx, 1);

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '설계파트너삭제',
      `[${removed.id}] ${removed.companyName} 파트너 기록 삭제`
    );
    saveDatabase(db);
    res.json({ workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.put('/api/business/pricing', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'BUSINESS_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const updates = Array.isArray(req.body?.tiers) ? req.body.tiers : [];
    for (const u of updates) {
      const tier = db.businessPlan.pricingTiers.find((t) => t.id === u?.id);
      if (!tier) continue;
      const price = Number(u.calibratedPriceManwon);
      if (Number.isFinite(price) && price >= 1 && price <= 5000) {
        tier.calibratedPriceManwon = Math.round(price);
      }
      if (typeof u.calibrationNote === 'string' && u.calibrationNote.trim()) {
        tier.calibrationNote = u.calibrationNote.trim().slice(0, 300);
      }
    }

    db.businessPlan.lastCalibratedAt = new Date().toISOString();
    if (typeof req.body?.calibrationSourceNote === 'string' && req.body.calibrationSourceNote.trim()) {
      db.businessPlan.calibrationSourceNote = req.body.calibrationSourceNote.trim().slice(0, 300);
    }
    db.businessPlan = recalculateBusinessFinancials(db.businessPlan);

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      'C5요금제교정',
      `C5 요금제 교정 단가 업데이트: ${db.businessPlan.pricingTiers
        .map((t) => `${t.name}=${t.calibratedPriceManwon}만원`)
        .join(', ')}`
    );
    saveDatabase(db);
    res.json({ businessPlan: db.businessPlan, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.put('/api/business/financials', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'BUSINESS_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    if (req.body?.monthlyChurnPct !== undefined) {
      const churn = Number(req.body.monthlyChurnPct);
      if (Number.isFinite(churn) && churn >= 0 && churn <= 25) {
        db.businessPlan.monthlyChurnPct = Number(churn.toFixed(1));
      }
    }
    if (req.body?.targetPilotConversionPct !== undefined) {
      const conv = Number(req.body.targetPilotConversionPct);
      if (Number.isFinite(conv) && conv >= 5 && conv <= 100) {
        db.businessPlan.targetPilotConversionPct = Math.round(conv);
      }
    }
    if (Array.isArray(req.body?.financialYears)) {
      for (const y of req.body.financialYears) {
        const fy = db.businessPlan.financialYears.find((item) => item.year === Number(y?.year));
        if (!fy) continue;
        if (y.customers) {
          for (const tierKey of ['starter', 'growth', 'business', 'enterprise'] as const) {
            const count = Number(y.customers[tierKey]);
            if (Number.isFinite(count) && count >= 0 && count <= 5000) {
              fy.customers[tierKey] = Math.round(count);
            }
          }
        }
        if (y.annualCostManwon !== undefined) {
          const cost = Number(y.annualCostManwon);
          if (Number.isFinite(cost) && cost >= 0 && cost <= 1000000) {
            fy.annualCostManwon = Math.round(cost);
          }
        }
      }
    }

    db.businessPlan = recalculateBusinessFinancials(db.businessPlan);
    const y3 = db.businessPlan.financialYears.find((y) => y.year === 3);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      'C9재무갱신',
      `C9 재무 가정 갱신 (월 이탈률 ${db.businessPlan.monthlyChurnPct}%, 3년차 예상 ARR ${y3?.calibratedArrManwon.toLocaleString()}만 원)`
    );
    saveDatabase(db);
    res.json({ businessPlan: db.businessPlan, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.post('/api/business/calibrate', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'BUSINESS_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const note =
      typeof req.body?.sourceNote === 'string' && req.body.sourceNote.trim()
        ? req.body.sourceNote.trim().slice(0, 300)
        : undefined;
    db.businessPlan = calibrateBusinessPlanFromPartners(
      db.businessPlan,
      db.designPartners,
      note
    );

    const y1 = db.businessPlan.financialYears.find((y) => y.year === 1);
    const y3 = db.businessPlan.financialYears.find((y) => y.year === 3);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      'C5_C9인터뷰교정',
      `설계 파트너 ${db.designPartners.length}곳 WTP 평균으로 C5 요금제 및 C9 재무표 자동 교정 (1년차 ARR ${y1?.calibratedArrManwon.toLocaleString()}만 원, 3년차 ARR ${y3?.calibratedArrManwon.toLocaleString()}만 원)`
    );
    saveDatabase(db);
    res.json({ businessPlan: db.businessPlan, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  app.post(
    '/api/ai/partner-calibration',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'AI_USE')) {
        sendForbidden(res, '인증된 워크스페이스 사용자');
        return;
      }
      try {
        const snapshot = buildWorkspaceSnapshot(db, actor.rbacRole);
        const result = await runAiPartnerCalibration(snapshot);
        res.json(result);
      } catch (err) {
        if (err instanceof AiServiceError) {
          res.status(err.status).json({ code: err.code, message: err.message });
          return;
        }
        res.status(502).json({
          code: 'AI_ERROR',
          message:
            err instanceof Error
              ? err.message
              : 'AI 파트너 인터뷰 및 가격 교정 분석에 실패했습니다.',
        });
      }
    }
  );

  // Documents
  app.post(
    '/api/documents/:type/issue',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'DOCUMENT_ISSUE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const rawType = String(req.params.type || '').toUpperCase() as DocumentType;
      const validTypes: DocumentType[] = [
        'ASSET',
        'OFFBOARDING',
        'RISK',
        'SOA',
        'EXEC_REPORT',
      ];
      if (!validTypes.includes(rawType)) {
        res.status(400).json({ code: 'INVALID_DOC_TYPE', message: '유효하지 않은 문서 유형입니다.' });
        return;
      }

      const executiveBrief =
        typeof req.body?.executiveBrief === 'string'
          ? req.body.executiveBrief.trim().slice(0, 15000)
          : undefined;
      const issued = createDocumentSnapshot(db, rawType, actor, executiveBrief);
      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '공식문서발행',
        `${issued.title} [${issued.docNo}] 스냅샷 발행 (SHA-256: ${issued.sha256.slice(0, 12)}...)`
      );
      saveDatabase(db);
      res.status(201).json({ issued, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  app.get('/api/audit/verify', safeRequireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const verification = verifyAuditChain(db.auditLogs);
    res.json(verification);
  });

  // ── P5 (보고 및 증적): 부서·기간별 현황과 감사 증적 내보내기 ──────────
  app.get('/api/reports/security-operations', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    const privileged = canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE') || actor.rbacRole === 'AUDITOR';
    if (!privileged) { sendForbidden(res, 'Owner/보안관리자/감사자'); return; }
    const from = typeof req.query.from === 'string' ? req.query.from : '';
    const to = typeof req.query.to === 'string' ? req.query.to : '';
    const inPeriod = (date?: string) => Boolean(date && (!from || date.slice(0, 10) >= from) && (!to || date.slice(0, 10) <= to));

    const deptCounts = db.departments.map((d) => {
      const memberIds = new Set(db.members.filter((m) => m.departmentId === d.id).map((m) => m.id));
      return {
        departmentId: d.id, name: d.name,
        memberCount: memberIds.size,
        assets: db.assets.filter((a) => a.ownerId && memberIds.has(a.ownerId)).length,
        activeAccounts: db.employeeAccounts.filter((a) => memberIds.has(a.memberId) && a.status !== 'REVOKED').length,
      };
    });

    const overdueTasks = db.checklistTasks.filter((t) =>
      t.status !== '완료' && t.status !== '해당없음' && t.dueDate && t.dueDate < new Date().toISOString().slice(0, 10)
    );
    const reviewOverdue = db.employeeAccounts.filter((a) =>
      a.status !== 'REVOKED' && a.reviewDueAt && a.reviewDueAt < new Date().toISOString().slice(0, 10)
    );
    const pendingApprovals = db.approvalRequests.filter((r) =>
      ['submitted', 'reviewing'].includes(r.status));

    const report = {
      generatedAt: new Date().toISOString(),
      criteria: { from: from || null, to: to || null, dataAsOf: new Date().toISOString() },
      departmentSummary: deptCounts,
      kpi: {
        totalMembers: db.members.filter((m) => m.status === '재직중').length,
        totalAssets: db.assets.filter((a) => a.status !== '폐기').length,
        activeAccounts: db.employeeAccounts.filter((a) => a.status !== 'REVOKED').length,
        checklistOverdue: overdueTasks.length,
        accountReviewOverdue: reviewOverdue.length,
        pendingApprovals: pendingApprovals.length,
        offboardingInProgress: db.offboardings.filter((o) => o.status !== '승인완료').length,
      },
      overdueChecklists: overdueTasks.map((t) => ({
        id: t.id, title: t.title, status: t.status, dueDate: t.dueDate, assigneeId: t.assigneeId,
      })),
      accountReviews: reviewOverdue.map((a) => ({
        id: a.id, provider: a.provider, username: a.username, reviewDueAt: a.reviewDueAt,
      })),
      pendingApprovalList: pendingApprovals.map((r) => ({
        id: r.id, type: r.type, title: r.title, status: r.status, requesterId: r.requesterId,
      })),
    };
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '보고서조회',
      `보안운영 현황 조회 — 기준 [${from || '전체'}~${to || '전체'}]`);
    saveDatabase(db);
    res.json({ report });
  });

  // 감사 증적 내보내기: 이메일·사번·전화 등 개인정보는 마스킹하고 해시체인 검증 결과를 동봉
  app.get('/api/reports/evidence-export', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (actor.rbacRole !== 'AUDITOR' && !canPerform(actor.rbacRole, 'DOCUMENT_ISSUE')) {
      sendForbidden(res, '감사자 또는 Owner'); return;
    }
    const mask = (value: string) => value.replace(/([^@\s.])[^@\s.]*@/, '$1***@');
    const exportedAt = new Date().toISOString();
    const verification = verifyAuditChain(db.auditLogs);
    const payload = {
      documentNo: `${db.tenant.docPrefix}-${exportedAt.slice(0, 10).replace(/-/g, '')}-EVD`,
      exportedAt,
      tenant: { id: db.tenant.id, name: db.tenant.name },
      dataAsOf: exportedAt,
      criteria: { scope: 'all', from: null, to: null },
      auditVerification: verification,
      events: db.auditLogs.map((log) => ({
        seq: log.seq, ts: log.ts, type: log.type,
        actorId: log.actorId, actorName: mask(log.actorName),
        detail: mask(log.detail),
        prevHash: log.prevHash, hash: log.hash,
      })),
      approvals: db.approvalRequests.map((r) => ({
        id: r.id, type: r.type, status: r.status,
        requesterId: r.requesterId, title: mask(r.title),
      })),
      checklistEvidence: db.checklistTasks.filter((t) => t.evidenceNote).map((t) => ({
        id: t.id, status: t.status, evidence: mask(t.evidenceNote ?? ''), completedBy: t.completedBy,
      })),
    };
    const exportHash = createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex');
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '감사증적내보내기',
      `감사 증적 ${payload.events.length}건 내보냄 (SHA-256: ${exportHash.slice(0, 12)}...)`);
    saveDatabase(db);
    res.json({ payload, exportHash });
  });

  // ── 실제 진단: 업로드된 설정 텍스트/JSON을 정적 분석한다 ─────────────
  app.post('/api/diagnostics', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'AI_USE')) {
      sendForbidden(res, '인증된 사용자');
      return;
    }
    const domain = req.body?.domain as DiagnosticDomain;
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    if (!content) {
      res.status(400).json({ code: 'MISSING_CONTENT', message: '분석할 설정 내용이 필요합니다.' });
      return;
    }
    const findings = analyzeConfig(domain, content);
    res.json({ findings, count: findings.length });
  });

  app.put('/api/tenant', safeRequireAuth, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'TENANT_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const docPrefix =
      typeof req.body?.docPrefix === 'string'
        ? req.body.docPrefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
        : '';

    if (!name || !docPrefix || docPrefix.length > 6) {
      res.status(400).json({
        code: 'INVALID_TENANT',
        message: '회사명과 영문 문서접두사(1~6자)를 올바르게 입력해 주세요.',
      });
      return;
    }

    db.tenant.name = name;
    db.tenant.docPrefix = docPrefix;
    if (typeof req.body?.allowOwnerSelfApprove === 'boolean') {
      db.tenant.allowOwnerSelfApprove = req.body.allowOwnerSelfApprove;
    }

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '조직설정변경',
      `테넌트 설정 변경: 회사명 [${db.tenant.name}], 접두사 [${db.tenant.docPrefix}], 등록자 본인승인 [${
        db.tenant.allowOwnerSelfApprove ? '허용' : '차단(직무분리)'
      }]`
    );
    saveDatabase(db);
    res.json({ tenant: db.tenant, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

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
