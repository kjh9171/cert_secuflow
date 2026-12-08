// 공식 문서 발행·전자서명 라우터.
// 흐름: 스냅샷 발행(초안) → 기안자 서명·상신 → 승인자 서명(승인 일자 기록) → 공식 발행본.
// 서명은 감사 로그(SHA-256 체인)에 함께 기록되어 사후 변조 여부를 추적할 수 있다.
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import {
  appendAuditRow,
  buildWorkspaceSnapshot,
  canPerform,
  createDocumentSnapshot,
  saveDatabase,
} from '../store.ts';
import type { PersistedDatabase } from '../store.ts';
import { sendForbidden } from '../http.ts';
import type {
  DocumentSignature,
  DocumentType,
  IssuedDocument,
  Member,
} from '../../src/shared/types.ts';

export interface DocumentRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

// 구버전 문서(서명 필드 없음)는 이미 발행된 문서로 취급한다.
function approvalStatusOf(doc: IssuedDocument): NonNullable<IssuedDocument['approvalStatus']> {
  return doc.approvalStatus ?? 'APPROVED';
}

function signatureOf(member: Member, signature: string, comment?: string): DocumentSignature {
  return {
    memberId: member.id,
    name: member.name,
    dept: member.dept,
    roleTitle: member.roleTitle,
    signature,
    signedAt: new Date().toISOString(),
    ...(comment ? { comment } : {}),
  };
}

export function createDocumentRouter(deps: DocumentRouterDeps): express.Router {
  const { db, safeRequireAuth } = deps;
  const router = express.Router();

  // ── 공식 보안 문서 발행(초안) ──
  router.post(
    '/api/documents/:type/issue',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'DOCUMENT_ISSUE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const rawType = String(req.params.type || '').toUpperCase() as DocumentType;
      const validTypes: DocumentType[] = ['ASSET', 'OFFBOARDING', 'RISK', 'SOA', 'EXEC_REPORT'];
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

  // ── 발행 문서 목록(서명 워크플로 포함) ──
  router.get('/api/documents', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'DOCUMENT_ISSUE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }
    res.json({ documents: db.issuedDocuments });
  });

  // ── 기안자 서명·상신: 작성자가 서명하고 승인자를 지정한다 ──
  router.post('/api/documents/:id/sign-draft', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    const doc = db.issuedDocuments.find((d) => d.id === req.params.id);
    if (!doc) {
      res.status(404).json({ code: 'NOT_FOUND', message: '문서를 찾을 수 없습니다.' });
      return;
    }
    if (approvalStatusOf(doc) !== 'DRAFT') {
      res.status(409).json({ code: 'INVALID_STATE', message: '초안 상태의 문서만 기안 서명할 수 있습니다.' });
      return;
    }
    // 기안자는 발행 요청자 본인이며, 부재 시 문서 발행 권한자로 대체한다.
    if (doc.createdById && doc.createdById !== actor.id && !canPerform(actor.rbacRole, 'DOCUMENT_ISSUE')) {
      sendForbidden(res, '문서 발행자 본인');
      return;
    }
    const signature = typeof req.body?.signature === 'string' ? req.body.signature.trim().slice(0, 80) : '';
    if (!signature) {
      res.status(400).json({ code: 'SIGNATURE_REQUIRED', message: '기안자 서명(성명)을 입력해 주세요.' });
      return;
    }
    const approver = db.members.find((m) => m.id === req.body?.approverId);
    if (
      !approver ||
      approver.id === actor.id ||
      approver.status !== '재직중' ||
      !canPerform(approver.rbacRole, 'DOCUMENT_ISSUE')
    ) {
      res.status(422).json({
        code: 'INVALID_APPROVER',
        message: '재직중인 승인자(Owner·보안관리자, 본인 제외)를 지정해 주세요.',
      });
      return;
    }
    doc.drafter = signatureOf(actor, signature);
    doc.approverId = approver.id;
    doc.approvalStatus = 'PENDING_APPROVAL';
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '보고서기안서명',
      `${doc.title} [${doc.docNo}] 기안자 서명(${signature}) · 승인자 [${approver.name}] 지정`
    );
    saveDatabase(db);
    res.json({ issued: doc, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  // ── 승인자 서명 승인: 지정 승인자만 가능하며 서명 일자를 함께 기록한다 ──
  router.post('/api/documents/:id/approve', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    const doc = db.issuedDocuments.find((d) => d.id === req.params.id);
    if (!doc) {
      res.status(404).json({ code: 'NOT_FOUND', message: '문서를 찾을 수 없습니다.' });
      return;
    }
    if (approvalStatusOf(doc) !== 'PENDING_APPROVAL') {
      res.status(409).json({ code: 'INVALID_STATE', message: '상신된 문서만 승인할 수 있습니다.' });
      return;
    }
    if (doc.approverId !== actor.id) {
      sendForbidden(res, '지정 승인자');
      return;
    }
    const signature = typeof req.body?.signature === 'string' ? req.body.signature.trim().slice(0, 80) : '';
    if (!signature) {
      res.status(400).json({ code: 'SIGNATURE_REQUIRED', message: '승인자 서명(성명)을 입력해 주세요.' });
      return;
    }
    const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim().slice(0, 500) : '';
    doc.approver = signatureOf(actor, signature, comment);
    doc.approvalStatus = 'APPROVED';
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '보고서승인서명',
      `${doc.title} [${doc.docNo}] 승인자 서명(${signature}) · 승인일 ${doc.approver.signedAt.slice(0, 10)}`
    );
    saveDatabase(db);
    res.json({ issued: doc, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  // ── 승인자 반려: 사유를 서명과 함께 기록한다 ──
  router.post('/api/documents/:id/reject', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    const doc = db.issuedDocuments.find((d) => d.id === req.params.id);
    if (!doc) {
      res.status(404).json({ code: 'NOT_FOUND', message: '문서를 찾을 수 없습니다.' });
      return;
    }
    if (approvalStatusOf(doc) !== 'PENDING_APPROVAL') {
      res.status(409).json({ code: 'INVALID_STATE', message: '상신된 문서만 반려할 수 있습니다.' });
      return;
    }
    if (doc.approverId !== actor.id) {
      sendForbidden(res, '지정 승인자');
      return;
    }
    const signature = typeof req.body?.signature === 'string' ? req.body.signature.trim().slice(0, 80) : '';
    const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim().slice(0, 500) : '';
    if (!signature || !comment) {
      res.status(400).json({ code: 'REASON_REQUIRED', message: '서명과 반려 사유를 입력해 주세요.' });
      return;
    }
    doc.rejection = signatureOf(actor, signature, comment);
    doc.approvalStatus = 'REJECTED';
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '보고서반려서명',
      `${doc.title} [${doc.docNo}] 반려(${signature}) — ${comment.slice(0, 80)}`
    );
    saveDatabase(db);
    res.json({ issued: doc, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  return router;
}
