// 플랫폼 관리자 콘솔 라우터: server.ts에서 분리한 관리자 신뢰 경계 도메인 묶음.
// 이용자(User/OrgMember)와 분리된 PlatformAdmin 저장소만 사용한다.
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import {
  clearLoginFailures,
  isLoginLocked,
  recordLoginFailure,
  verifyPassword,
} from '../auth.ts';
import {
  createPlatformAdmin,
  deletePlatformAdmin,
  findPlatformAdminByEmail,
  findPlatformAdminById,
  incrementPlatformAdminTokenVersion,
  listPlatformAdmins,
  recordPlatformAdminLogin,
  toPublicPlatformAdmin,
  updatePlatformAdmin,
} from '../platform-admins.ts';
import type { PlatformAdminRecord, PlatformAdminRole } from '../platform-admins.ts';

export interface PlatformAdminRouterDeps {
  // 플랫폼 관리자 전용 Bearer 검증 미들웨어(currentPlatformAdmin 주입).
  requirePlatformAdmin: RequestHandler;
  // scope=platform-admin 토큰을 서명한다(SESSION_SECRET 클로저 사용).
  signPlatformAdminToken: (adminId: string, tokenVersion: number) => Promise<string>;
}

// requirePlatformAdmin이 currentPlatformAdmin을 주입한 요청.
type PlatformAdminRequest = Request & { currentPlatformAdmin?: PlatformAdminRecord };

// 관리자 관리 API 전용: 최고 관리자(SUPER_ADMIN)만 계정을 생성·수정·삭제할 수 있다.
function requireSuperAdmin(req: PlatformAdminRequest, res: Response): boolean {
  if (req.currentPlatformAdmin?.role !== 'SUPER_ADMIN') {
    res.status(403).json({ code: 'FORBIDDEN', message: 'SUPER_ADMIN 권한이 필요합니다.' });
    return false;
  }
  return true;
}

export function createPlatformAdminRouter(deps: PlatformAdminRouterDeps): express.Router {
  const { requirePlatformAdmin, signPlatformAdminToken } = deps;
  const router = express.Router();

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

  router.post(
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

  router.post(
    '/api/platform-admin/logout',
    requirePlatformAdmin,
    adminRoute(async (req, res) => {
      const admin = req.currentPlatformAdmin!;
      await incrementPlatformAdminTokenVersion(admin.id);
      res.json({ ok: true });
    })
  );

  router.get(
    '/api/platform-admin/me',
    requirePlatformAdmin,
    adminRoute(async (req, res) => {
      res.json({ admin: toPublicPlatformAdmin(req.currentPlatformAdmin!) });
    })
  );

  // 본인 비밀번호 변경: 변경 시 tokenVersion이 올라가 현재 세션도 폐기된다.
  router.post(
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

  router.get(
    '/api/platform-admin/admins',
    requirePlatformAdmin,
    adminRoute(async (_req, res) => {
      const admins = await listPlatformAdmins();
      res.json({ admins: admins.map(toPublicPlatformAdmin) });
    })
  );

  router.post(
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

  router.patch(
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

  router.delete(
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

  return router;
}
