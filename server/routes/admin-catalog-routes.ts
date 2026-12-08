// 자가진단·스캔규칙·설정 카탈로그 라우터: server.ts에서 분리한 관리자 설정 도메인 묶음.
// ISMS-P 자가진단(SoA 반영), 취약점 스캔 규칙, 자가진단 문항, 퇴직 체크리스트 템플릿을 관리한다.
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
import { calculateSelfCheckStats } from '../../src/shared/risk.ts';
import type {
  AssetCategory,
  CiaGrade,
  Member,
  OffboardingTemplateItem,
  ScanRule,
  ScanScriptLanguage,
  SelfCheckAnswer,
  SelfCheckQuestion,
  SoaStatus,
  TaskType,
  VulnDomain,
} from '../../src/shared/types.ts';

export interface AdminCatalogRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createAdminCatalogRouter(deps: AdminCatalogRouterDeps): express.Router {
  const { db, safeRequireAuth } = deps;
  const router = express.Router();

  router.put('/api/selfcheck', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.post('/api/selfcheck/apply', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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
  router.post('/api/admin/scan-rules', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.put('/api/admin/scan-rules/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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

  router.delete('/api/admin/scan-rules/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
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
  router.post(
    '/api/admin/selfcheck-questions',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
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
  router.put(
    '/api/admin/selfcheck-questions/:id',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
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

  router.delete(
    '/api/admin/selfcheck-questions/:id',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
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
  router.post(
    '/api/admin/offboarding-templates',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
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

  router.put(
    '/api/admin/offboarding-templates/:id',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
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

  router.delete(
    '/api/admin/offboarding-templates/:id',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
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


  return router;
}
