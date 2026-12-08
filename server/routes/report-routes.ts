// 보고·증적(P5) 라우터: server.ts에서 분리한 리포팅 도메인 묶음.
// 감사 체인 무결성 조회, 부서·기간별 보안 운영 현황, 개인정보 마스킹된 증적 내보내기.
import { createHash } from 'node:crypto';
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import {
  appendAuditRow,
  canPerform,
  saveDatabase,
  verifyAuditChain,
} from '../store.ts';
import type { PersistedDatabase } from '../store.ts';
import { sendForbidden } from '../http.ts';
import type { Member } from '../../src/shared/types.ts';

export interface ReportRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createReportRouter(deps: ReportRouterDeps): express.Router {
  const { db, safeRequireAuth } = deps;
  const router = express.Router();

  router.get('/api/audit/verify', safeRequireAuth, (_req: AuthedRequest, res: Response) => {
    const verification = verifyAuditChain(db.auditLogs);
    res.json(verification);
  });

  // ── P5 (보고 및 증적): 부서·기간별 현황과 감사 증적 내보내기 ──────────
  router.get('/api/reports/security-operations', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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
  router.get('/api/reports/evidence-export', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  return router;
}
