// 보안점검·체크리스트 라우터: server.ts에서 분리한 P2 도메인 묶음.
// 템플릿 → 인스턴스 → 태스크 3계층 모델의 조회·생성·수정·취소를 담당한다.
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import { appendAuditRow, canPerform, saveDatabase } from '../store.ts';
import type { PersistedDatabase } from '../store.ts';
import { sendForbidden } from '../http.ts';
import type {
  ChecklistCategory,
  ChecklistInstance,
  ChecklistTask,
  ChecklistTaskStatus,
  ChecklistTemplate,
  ChecklistTemplateItem,
  Member,
  RbacRole,
} from '../../src/shared/types.ts';

export interface ChecklistRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createChecklistRouter(deps: ChecklistRouterDeps): express.Router {
  const { db, safeRequireAuth } = deps;
  const router = express.Router();

  // ── P2 (보안 체크리스트): 템플릿 → 인스턴스 → 태스크 ──────────────────
  // 목록은 인증된 전 역할이 조회 가능(담당자·기한 확인 목적)
  router.get('/api/checklists/templates', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    res.json({ templates: db.checklistTemplates, items: db.checklistTemplateItems });
  });

  router.post('/api/checklists/templates', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }
    const category = req.body?.category as ChecklistCategory;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    if (!name || !['ONBOARD', 'TRANSFER', 'PERIODIC', 'OFFBOARD'].includes(category)) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '템플릿명과 유효한 분류가 필요합니다.' });
      return;
    }
    const template: ChecklistTemplate = {
      id: `TPL-${Date.now()}`, category, name, description, enabled: true,
    };
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const validRoles: RbacRole[] = ['OWNER', 'SECURITY_ADMIN', 'ASSET_OWNER', 'VIEWER', 'AUDITOR'];
    const newItems: ChecklistTemplateItem[] = [];
    for (const [idx, raw] of rawItems.entries()) {
      const title = typeof raw?.title === 'string' ? raw.title.trim() : '';
      if (!title) continue;
      const role = validRoles.includes(raw?.defaultAssigneeRole) ? raw.defaultAssigneeRole : 'SECURITY_ADMIN';
      const dueDays = Number(raw?.dueDays);
      newItems.push({
        id: `${template.id}-I${String(idx + 1).padStart(2, '0')}`,
        templateId: template.id,
        title,
        description: typeof raw?.description === 'string' ? raw.description.trim() : '',
        required: raw?.required !== false,
        defaultAssigneeRole: role,
        dueDays: Number.isFinite(dueDays) && dueDays >= 0 ? Math.min(dueDays, 365) : 7,
      });
    }
    db.checklistTemplates.push(template);
    db.checklistTemplateItems.push(...newItems);
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트템플릿생성',
      `템플릿 [${template.name}] 생성 — 항목 ${newItems.length}개`);
    res.status(201).json({ template, items: newItems });
  });

  router.patch('/api/checklists/templates/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }
    const template = db.checklistTemplates.find((t) => t.id === req.params.id);
    if (!template) {
      res.status(404).json({ code: 'NOT_FOUND', message: '템플릿을 찾을 수 없습니다.' });
      return;
    }
    if (typeof req.body?.enabled === 'boolean') template.enabled = req.body.enabled;
    if (typeof req.body?.name === 'string' && req.body.name.trim()) template.name = req.body.name.trim();
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트템플릿수정',
      `템플릿 [${template.name}] 수정 — 활성 [${template.enabled}]`);
    res.json({ template });
  });

  // 템플릿 삭제: 관리자(또는 위임받은 보안관리자)만. 진행 중 인스턴스가 있으면 거부한다.
  router.delete('/api/checklists/templates/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }
    const idx = db.checklistTemplates.findIndex((t) => t.id === req.params.id);
    if (idx < 0) {
      res.status(404).json({ code: 'NOT_FOUND', message: '템플릿을 찾을 수 없습니다.' });
      return;
    }
    const active = db.checklistInstances.some(
      (i) => i.templateId === req.params.id && i.status === '진행중'
    );
    if (active) {
      res.status(409).json({
        code: 'INSTANCE_IN_PROGRESS',
        message: '진행 중인 실행건이 있어 템플릿을 삭제할 수 없습니다. 실행건을 먼저 완료·취소해 주세요.',
      });
      return;
    }
    const [removed] = db.checklistTemplates.splice(idx, 1);
    db.checklistTemplateItems = db.checklistTemplateItems.filter((it) => it.templateId !== removed.id);
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트템플릿삭제',
      `템플릿 [${removed.name}] 삭제`);
    res.json({ ok: true });
  });

  // 템플릿 항목 추가: 사안별 점검 항목을 관리자가 직접 보강한다.
  router.post('/api/checklists/templates/:id/items', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }
    const template = db.checklistTemplates.find((t) => t.id === req.params.id);
    if (!template) {
      res.status(404).json({ code: 'NOT_FOUND', message: '템플릿을 찾을 수 없습니다.' });
      return;
    }
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '항목 제목을 입력해 주세요.' });
      return;
    }
    const validRoles: RbacRole[] = ['OWNER', 'SECURITY_ADMIN', 'ASSET_OWNER', 'VIEWER', 'AUDITOR'];
    const role = validRoles.includes(req.body?.defaultAssigneeRole)
      ? (req.body.defaultAssigneeRole as RbacRole)
      : 'SECURITY_ADMIN';
    const dueDays = Number(req.body?.dueDays);
    const item: ChecklistTemplateItem = {
      id: `${template.id}-I${Date.now().toString(36)}`,
      templateId: template.id,
      title,
      description:
        typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 500) : '',
      required: req.body?.required !== false,
      defaultAssigneeRole: role,
      dueDays: Number.isFinite(dueDays) && dueDays >= 0 ? Math.min(dueDays, 365) : 7,
    };
    db.checklistTemplateItems.push(item);
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트항목추가',
      `템플릿 [${template.name}] 항목 추가 — ${item.title}`);
    res.status(201).json({ item });
  });

  // 템플릿 항목 수정
  router.patch('/api/checklists/template-items/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }
    const item = db.checklistTemplateItems.find((it) => it.id === req.params.id);
    if (!item) {
      res.status(404).json({ code: 'NOT_FOUND', message: '항목을 찾을 수 없습니다.' });
      return;
    }
    if (typeof req.body?.title === 'string' && req.body.title.trim()) item.title = req.body.title.trim();
    if (typeof req.body?.description === 'string') item.description = req.body.description.trim().slice(0, 500);
    if (typeof req.body?.required === 'boolean') item.required = req.body.required;
    if (typeof req.body?.defaultAssigneeRole === 'string') {
      const validRoles: RbacRole[] = ['OWNER', 'SECURITY_ADMIN', 'ASSET_OWNER', 'VIEWER', 'AUDITOR'];
      if (validRoles.includes(req.body.defaultAssigneeRole)) {
        item.defaultAssigneeRole = req.body.defaultAssigneeRole as RbacRole;
      }
    }
    const dueDays = Number(req.body?.dueDays);
    if (Number.isFinite(dueDays) && dueDays >= 0) item.dueDays = Math.min(dueDays, 365);
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트항목수정',
      `항목 [${item.title}] 수정`);
    res.json({ item });
  });

  // 템플릿 항목 삭제
  router.delete('/api/checklists/template-items/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }
    const idx = db.checklistTemplateItems.findIndex((it) => it.id === req.params.id);
    if (idx < 0) {
      res.status(404).json({ code: 'NOT_FOUND', message: '항목을 찾을 수 없습니다.' });
      return;
    }
    const [removed] = db.checklistTemplateItems.splice(idx, 1);
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트항목삭제',
      `항목 [${removed.title}] 삭제`);
    res.json({ ok: true });
  });

  router.get('/api/checklists/instances', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    const isPrivileged = canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE') || actor.rbacRole === 'AUDITOR';
    const memberId = typeof req.query.memberId === 'string' ? req.query.memberId : '';
    const instances = db.checklistInstances.filter((i) =>
      (isPrivileged || i.memberId === actor.id) && (!memberId || i.memberId === memberId)
    );
    const ids = new Set(instances.map((i) => i.id));
    res.json({ instances, tasks: db.checklistTasks.filter((t) => ids.has(t.instanceId)) });
  });

  router.post('/api/checklists/instances', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }
    const templateId = typeof req.body?.templateId === 'string' ? req.body.templateId : '';
    const memberId = typeof req.body?.memberId === 'string' ? req.body.memberId : '';
    const template = db.checklistTemplates.find((t) => t.id === templateId && t.enabled);
    if (!template) {
      res.status(404).json({ code: 'TEMPLATE_NOT_FOUND', message: '활성 템플릿을 찾을 수 없습니다.' });
      return;
    }
    if (!db.members.some((m) => m.id === memberId)) {
      res.status(404).json({ code: 'MEMBER_NOT_FOUND', message: '임직원을 찾을 수 없습니다.' });
      return;
    }
    const now = new Date();
    const dueBase = now.getTime();
    const instance: ChecklistInstance = {
      id: `CHK-${Date.now()}`,
      templateId,
      memberId,
      status: '진행중',
      createdBy: actor.id,
      createdAt: now.toISOString(),
    };
    const assignees: Record<string, string> = (req.body?.assignees && typeof req.body.assignees === 'object')
      ? req.body.assignees as Record<string, string> : {};
    const templateItems = db.checklistTemplateItems.filter((i) => i.templateId === templateId);
    const tasks: ChecklistTask[] = templateItems.map((item, idx) => {
      const assigneeId = assignees[item.id];
      return {
        id: `${instance.id}-T${String(idx + 1).padStart(2, '0')}`,
        instanceId: instance.id,
        templateItemId: item.id,
        title: item.title,
        status: '미착수',
        ...(assigneeId && db.members.some((m) => m.id === assigneeId) ? { assigneeId } : {}),
        dueDate: new Date(dueBase + item.dueDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      };
    });
    db.checklistInstances.push(instance);
    db.checklistTasks.push(...tasks);
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트생성',
      `임직원 [${memberId}]에 템플릿 [${template.name}] 실행건 생성 — 태스크 ${tasks.length}개`);
    res.status(201).json({ instance, tasks });
  });

  router.patch('/api/checklists/tasks/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    const task = db.checklistTasks.find((t) => t.id === req.params.id);
    if (!task) {
      res.status(404).json({ code: 'NOT_FOUND', message: '체크리스트 항목을 찾을 수 없습니다.' });
      return;
    }
    const instance = db.checklistInstances.find((i) => i.id === task.instanceId)!;
    const privileged = canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE');
    // 담당자 본인 또는 관리자만 처리 가능
    if (!privileged && task.assigneeId !== actor.id) {
      sendForbidden(res, '담당자 본인 또는 관리자');
      return;
    }
    if (instance.status !== '진행중') {
      res.status(409).json({ code: 'INSTANCE_CLOSED', message: '이미 종료된 체크리스트입니다.' });
      return;
    }
    const status = req.body?.status as ChecklistTaskStatus;
    if (status && !['미착수', '진행중', '완료', '해당없음', '예외승인'].includes(status)) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '올바르지 않은 상태입니다.' });
      return;
    }
    if (typeof req.body?.assigneeId === 'string') {
      const assigneeId = req.body.assigneeId.trim();
      if (!db.members.some((m) => m.id === assigneeId)) {
        res.status(404).json({ code: 'MEMBER_NOT_FOUND', message: '담당자를 찾을 수 없습니다.' });
        return;
      }
      task.assigneeId = assigneeId;
    }
    if (typeof req.body?.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.dueDate)) {
      task.dueDate = req.body.dueDate;
    }
    if (typeof req.body?.evidenceNote === 'string') {
      task.evidenceNote = req.body.evidenceNote.trim().slice(0, 2000);
    }
    if (status) {
      // 증적 없는 완료·예외승인 차단(설계서 §3.3: 계정 차단은 검증 증적 근거로 완료)
      if ((status === '완료' || status === '예외승인') && !task.evidenceNote) {
        res.status(422).json({ code: 'EVIDENCE_REQUIRED', message: '완료·예외승인에는 증적 메모가 필요합니다.' });
        return;
      }
      const before = task.status;
      task.status = status;
      if (status === '완료' || status === '예외승인') {
        task.completedAt = new Date().toISOString();
        task.completedBy = actor.id;
      } else {
        task.completedAt = undefined;
        task.completedBy = undefined;
      }
      appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트항목처리',
        `항목 [${task.title}] 상태 ${before} → ${status}${task.evidenceNote ? ` — 증적: ${task.evidenceNote.slice(0, 80)}` : ''}`);
    } else if (req.body?.assigneeId !== undefined || req.body?.dueDate !== undefined) {
      appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트항목할당',
        `항목 [${task.title}] 담당자/기한 변경`);
    }
    if (db.checklistTasks.filter((t) => t.instanceId === instance.id && t.status === '완료').length
        === db.checklistTasks.filter((t) => t.instanceId === instance.id).length) {
      instance.status = '완료';
    }
    saveDatabase(db);
    res.json({ task });
  });

  router.post('/api/checklists/instances/:id/cancel', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'CHECKLIST_ADMIN_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }
    const instance = db.checklistInstances.find((i) => i.id === req.params.id);
    if (!instance) {
      res.status(404).json({ code: 'NOT_FOUND', message: '실행건을 찾을 수 없습니다.' });
      return;
    }
    instance.status = '취소';
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '체크리스트취소',
      `실행건 [${instance.id}] 취소`);
    res.json({ instance });
  });

  return router;
}
