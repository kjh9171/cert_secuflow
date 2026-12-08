// 취약점·위험·SoA 라우터: server.ts에서 분리한 보안 평가 도메인 묶음.
// 취약점 등록/상태 변경/삭제, 자산 스캔 기록, 위험 설정·처리계획, SoA 통제 관리.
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
import { calculateAssetRisk } from '../../src/shared/risk.ts';
import type {
  CiaGrade,
  Member,
  RiskTreatmentStrategy,
  SoAControl,
  SoaStatus,
  VulnDomain,
  VulnStatus,
} from '../../src/shared/types.ts';

export interface VulnRiskRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createVulnRiskRouter(deps: VulnRiskRouterDeps): express.Router {
  const { db, safeRequireAuth } = deps;
  const router = express.Router();

  // Vulnerabilities
  router.patch(
    '/api/vulnerabilities/:id/status',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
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

  router.post('/api/vulnerabilities', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.put('/api/vulnerabilities/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.delete('/api/vulnerabilities/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.post(
    '/api/assets/:id/scans',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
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
  router.put('/api/risks/config', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.patch(
    '/api/risks/:assetId/treatment',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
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
  router.post('/api/admin/soa', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.patch('/api/soa/:code', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.delete('/api/admin/soa/:code', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  return router;
}
