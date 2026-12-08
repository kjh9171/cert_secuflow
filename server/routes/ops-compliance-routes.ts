// 운영현황·컴플라이언스 라우터: server.ts에서 분리한 운영 보고 도메인 묶음.
// 운영현황 보고서(OpsReport) 생성·수정·삭제와 법규 컴플라이언스 등록·수정을 담당한다.
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import {
  appendAuditRow,
  buildWorkspaceSnapshot,
  canPerform,
  saveDatabase,
} from '../store.ts';
import type { PersistedDatabase } from '../store.ts';
import { sendForbidden } from '../http.ts';
import type {
  CiaGrade,
  ComplianceLaw,
  ComplianceStatus,
  Member,
  OpsCategory,
  OpsStage,
} from '../../src/shared/types.ts';

export interface OpsComplianceRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createOpsComplianceRouter(deps: OpsComplianceRouterDeps): express.Router {
  const { db, safeRequireAuth } = deps;
  const router = express.Router();

  router.post('/api/ops-reports', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.patch(
    '/api/ops-reports/:id',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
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

  router.delete(
    '/api/ops-reports/:id',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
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
  router.post('/api/compliance', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.patch(
    '/api/compliance/:id',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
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


  return router;
}
