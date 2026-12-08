// 멀티테넌트 고객 관리 라우터: server.ts에서 분리한 테넌트 운영 도메인 묶음.
// 테넌트 목록·생성·활성화·설정·비밀번호 일괄 재발급·삭제를 담당한다.
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import { hashPassword } from '../auth.ts';
import { isPrismaEnabled } from '../prismaClient.ts';
import { updateAuthPasswordsForMembers } from '../repositories.ts';
import {
  activateTenant,
  appendAuditRow,
  canPerform,
  deleteTenantState,
  getAllTenantStates,
  getTenantState,
  persistTenantState,
  registerTenantState,
  saveDatabase,
} from '../store.ts';
import type { PersistedDatabase } from '../store.ts';
import { sendForbidden } from '../http.ts';
import type { Member } from '../../src/shared/types.ts';

export interface TenantRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
  // 테넌트 활성화 시 앱의 활성 상태 참조를 새 인스턴스로 재바인드한다.
  setActiveDb: (next: PersistedDatabase) => void;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createTenantRouter(deps: TenantRouterDeps): express.Router {
  const { db, safeRequireAuth, setActiveDb } = deps;
  const router = express.Router();

  // ── 멀티테넌트: 고객 관리 API ──────────────────────────────────────
  router.get('/api/admin/tenants', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'TENANT_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }
    res.json({ tenants: Object.keys(getAllTenantStates()) });
  });

  router.post('/api/admin/tenants', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.post('/api/admin/tenants/:id/activate', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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
    // 활성 참조 재바인딩: 이후 모든 요청이 새 테넌트 상태를 사용하도록 앱에 위임한다.
    setActiveDb(state);
    res.json({ id: state.tenant.id, activated: true });
  });

  router.put('/api/admin/tenants/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.put('/api/admin/tenants/:id/password', safeRequireAuth, async (req: AuthedRequest, res: Response) => {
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

  router.delete('/api/admin/tenants/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  return router;
}
