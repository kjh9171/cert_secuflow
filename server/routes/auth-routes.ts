// 인증 API 라우터: server.ts의 createApiApp에서 분리한 인증 도메인 묶음.
// db·세션 서명·레이트리밋처럼 앱 인스턴스에 묶인 의존성만 주입받고,
// 나머지 헬퍼는 각 모듈에서 직접 가져와 라우터 단위로 테스트·이동이 가능하게 한다.
import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import {
  clearLoginFailures,
  hashPassword,
  isLoginLocked,
  recordLoginFailure,
  toPublicMember,
  verifyPassword,
} from '../auth.ts';
import {
  consumePasswordResetToken,
  countAuthMembers,
  createAuthMember,
  createPasswordResetToken,
  findAuthMemberByEmail,
  incrementAuthTokenVersion,
  updateAuthPassword,
} from '../repositories.ts';
import { isPrismaEnabled } from '../prismaClient.ts';
import { isMailerConfigured, sendPasswordResetEmail } from '../mailer.ts';
import { sendTelegramAlert } from '../telegram.ts';
import { appendAuditRow, ensureDepartment, saveDatabase } from '../store.ts';
import type { PersistedDatabase } from '../store.ts';
import type { Member, MemberStatus, RbacRole } from '../../src/shared/types.ts';

export interface AuthRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // 인증 API 공통 래퍼: 예외를 표준 JSON 응답으로 변환한다.
  authRoute: (handler: (req: Request, res: Response) => Promise<void>) => RequestHandler;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
  // SESSION_SECRET으로 세션 JWT를 서명한다.
  signSessionToken: (memberId: string, tenantId?: string, tokenVersion?: number) => Promise<string>;
  // 공개 가입 IP 레이트리밋(인스턴스 단위 고정 창).
  signupRateLimited: (req: Request) => boolean;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createAuthRouter(deps: AuthRouterDeps): express.Router {
  const { db, authRoute, safeRequireAuth, signSessionToken, signupRateLimited } = deps;
  const router = express.Router();

  // 비밀번호 로그인: 이메일+비밀번호를 검증한 뒤에만 토큰을 발급한다
  router.post('/api/auth/session', authRoute(async (req: Request, res: Response) => {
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
  router.post('/api/auth/logout', safeRequireAuth, authRoute(async (req: AuthedRequest, res: Response) => {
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
  router.post('/api/auth/impersonate', authRoute(async (req: Request, res: Response) => {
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
  router.post('/api/auth/password', safeRequireAuth, authRoute(async (req: AuthedRequest, res: Response) => {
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
  router.post('/api/auth/forgot-password', authRoute(async (req: Request, res: Response) => {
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
        const { generateResetToken, storeResetToken } = await import('../auth.ts');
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
  router.post('/api/auth/reset-password', authRoute(async (req: Request, res: Response) => {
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
      const { consumeResetToken } = await import('../auth.ts');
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
  router.post('/api/auth/find-account', authRoute(async (req: Request, res: Response) => {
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
  router.post('/api/auth/signup', authRoute(async (req: Request, res: Response) => {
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

  return router;
}
