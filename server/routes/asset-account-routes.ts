// 자산 배정·임직원 계정 생명주기 라우터: server.ts에서 분리한 P4 도메인 묶음.
// 승인된 결재와 연결된 자산 배정, 계정 발급·회수·정기 검토를 담당한다.
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import { appendAuditRow, canPerform, saveDatabase } from '../store.ts';
import type { PersistedDatabase } from '../store.ts';
import { sendForbidden } from '../http.ts';
import type {
  AccountStatus,
  AssetAssignment,
  AssetAssignmentAction,
  EmployeeAccount,
  Member,
} from '../../src/shared/types.ts';

export interface AssetAccountRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createAssetAccountRouter(deps: AssetAccountRouterDeps): express.Router {
  const { db, safeRequireAuth } = deps;
  const router = express.Router();

  // ── P4 (자산·계정 생명주기) ─────────────────────────────────────────
  router.get('/api/assets/:id/assignments', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const asset = db.assets.find((a) => a.id === req.params.id);
    if (!asset) { res.status(404).json({ code: 'NOT_FOUND', message: '자산을 찾을 수 없습니다.' }); return; }
    // 소유자 또는 관리자만 배정 이력 조회
    const actor = req.currentMember!;
    if (asset.ownerId !== actor.id && !canPerform(actor.rbacRole, 'ASSET_WRITE_ANY')) {
      sendForbidden(res, '자산 소유자 또는 관리자'); return;
    }
    res.json({ assignments: db.assetAssignments.filter((a) => a.assetId === asset.id) });
  });

  router.post('/api/assets/:id/assignments', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.get('/api/accounts', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    const privileged = canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE') || actor.rbacRole === 'AUDITOR';
    const memberId = typeof req.query.memberId === 'string' ? req.query.memberId : '';
    const accounts = db.employeeAccounts.filter((a) =>
      (privileged || a.memberId === actor.id) && (!memberId || a.memberId === memberId));
    res.json({ accounts });
  });

  router.post('/api/accounts', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.patch('/api/accounts/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.post('/api/accounts/:id/review', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  return router;
}
