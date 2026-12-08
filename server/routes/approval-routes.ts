// 공통 신청·결재 엔진 라우터: server.ts에서 분리한 결재 도메인 묶음.
// 결재 이벤트 기록·기본 결재자 산정은 이 도메인에만 쓰이므로 함께 이동했다.
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import { appendAuditRow, canPerform, saveDatabase } from '../store.ts';
import type { PersistedDatabase } from '../store.ts';
import { sendForbidden } from '../http.ts';
import type {
  ApprovalDecision,
  ApprovalRequest,
  ApprovalType,
  Member,
  RbacRole,
} from '../../src/shared/types.ts';

export interface ApprovalRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createApprovalRouter(deps: ApprovalRouterDeps): express.Router {
  const { db, safeRequireAuth } = deps;
  const router = express.Router();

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

  router.get('/api/approvals', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.post('/api/approvals', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.post('/api/approvals/:id/submit', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.post('/api/approvals/:id/decisions', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.post('/api/approvals/:id/execute', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.post('/api/approvals/:id/cancel', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  return router;
}
