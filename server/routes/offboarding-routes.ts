// 퇴직·오프보딩 라우터: server.ts에서 분리한 퇴직 프로세스 도메인 묶음.
// 퇴직 등록(자산·섀도우 IT 자동 연동), 체크리스트 항목 CRUD, 최종 승인 검증을 담당한다.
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
import type { Member, Offboarding, OffboardingTask, TaskType } from '../../src/shared/types.ts';

export interface OffboardingRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createOffboardingRouter(deps: OffboardingRouterDeps): express.Router {
  const { db, safeRequireAuth } = deps;
  const router = express.Router();

  // Offboarding
  router.post('/api/offboardings', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'OFFBOARDING_CREATE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const memberId =
      typeof req.body?.memberId === 'string' ? req.body.memberId.trim() : '';
    const resignationDate =
      typeof req.body?.resignationDate === 'string'
        ? req.body.resignationDate.trim()
        : '';

    const targetMember = db.members.find((m) => m.id === memberId);
    if (!targetMember) {
      res.status(404).json({ code: 'MEMBER_NOT_FOUND', message: '임직원을 찾을 수 없습니다.' });
      return;
    }
    if (targetMember.status !== '재직중') {
      res.status(409).json({
        code: 'ALREADY_OFFBOARDING',
        message: '이미 퇴직 진행 중이거나 퇴직 완료된 임직원입니다.',
      });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(resignationDate)) {
      res.status(400).json({
        code: 'INVALID_DATE',
        message: '유효한 퇴직 예정일(YYYY-MM-DD)을 입력해 주세요.',
      });
      return;
    }

    const ownedAssets = db.assets.filter(
      (a) => a.ownerId === memberId && a.status !== '폐기'
    );
    const activeShadowIts = db.shadowIts.filter(
      (s) => s.userId === memberId && s.status !== '차단완료' && !s.linkedAssetId
    );
    const now = Date.now();
    const tasks: OffboardingTask[] = ownedAssets.map((a, idx) => {
      a.status = '반납대기';
      return {
        id: `TSK-${now}-${idx}`,
        type: a.category === '클라우드/SaaS' ? 'ACCOUNT_REVOKE' : 'ASSET_RETURN',
        title: `연동 자산 회수/반납: ${a.name} (${a.id})`,
        linkedAssetId: a.id,
        completed: false,
      };
    });

    activeShadowIts.forEach((s, idx) => {
      tasks.push({
        id: `TSK-${now}-shw-${idx}`,
        type: 'ACCOUNT_REVOKE',
        title: `섀도우 IT 계정 해지: ${s.appName} (${s.id})`,
        linkedAssetId: null,
        linkedShadowItId: s.id,
        completed: false,
      });
    });

    const enabledTemplates = db.offboardingTemplates.filter((t) => t.enabled);
    enabledTemplates.forEach((tpl, idx) => {
      tasks.push({
        id: `TSK-${now}-tpl-${idx}`,
        type: tpl.type,
        title: tpl.title,
        linkedAssetId: null,
        completed: false,
      });
    });

    targetMember.status = '퇴직진행';
    const nextNum = String(db.offboardings.length + 1).padStart(3, '0');
    const newOff = {
      id: `OFF-${nextNum}`,
      memberId,
      createdBy: actor.id,
      resignationDate,
      status: '진행중' as const,
      approvedBy: null,
      tasks,
    };
    db.offboardings.unshift(newOff);

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '퇴직자등록',
      `${targetMember.name}(${targetMember.dept}) 퇴직 프로세스 생성 — 보유 자산 ${ownedAssets.length}건 · 섀도우 IT ${activeShadowIts.length}건 자동 연동`
    );
    saveDatabase(db);
    res.status(201).json({ offboarding: newOff, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  router.patch(
    '/api/offboardings/:id/tasks/:taskId',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
      const actor = req.currentMember!;
      const off = db.offboardings.find((o) => o.id === req.params.id);
      if (!off) {
        res.status(404).json({ code: 'NOT_FOUND', message: '퇴직 건을 찾을 수 없습니다.' });
        return;
      }
      if (off.status === '승인완료') {
        res.status(409).json({
          code: 'ALREADY_APPROVED',
          message: '최종 승인 완료된 퇴직 건은 수정할 수 없습니다.',
        });
        return;
      }

      const task = off.tasks.find((t) => t.id === req.params.taskId);
      if (!task) {
        res.status(404).json({ code: 'TASK_NOT_FOUND', message: '체크리스트 항목을 찾을 수 없습니다.' });
        return;
      }

      const linkedAsset = task.linkedAssetId
        ? db.assets.find((a) => a.id === task.linkedAssetId)
        : null;
      const isOwnTask = linkedAsset?.ownerId === actor.id;

      if (
        !canPerform(actor.rbacRole, 'OFFBOARDING_TASK_ANY') &&
        !canPerform(actor.rbacRole, 'OFFBOARDING_TASK_OWN', isOwnTask)
      ) {
        sendForbidden(res, '보안관리자 또는 해당 자산 책임자');
        return;
      }

      const nextCompleted =
        typeof req.body?.completed === 'boolean' ? req.body.completed : !task.completed;
      task.completed = nextCompleted;
      task.completedAt = nextCompleted ? new Date().toISOString() : undefined;
      task.completedBy = nextCompleted ? actor.id : undefined;

      const emp = db.members.find((m) => m.id === off.memberId);

      if (task.linkedShadowItId) {
        const shw = db.shadowIts.find((s) => s.id === task.linkedShadowItId);
        if (shw && nextCompleted && shw.status !== '공식편입') {
          shw.status = '차단완료';
          shw.resolvedAt = new Date().toISOString().slice(0, 10);
        }
      }

      if (linkedAsset) {
        linkedAsset.status = nextCompleted ? '가용(보관)' : '반납대기';
        appendAuditRow(
          db,
          actor.id,
          `${actor.name} (${actor.dept})`,
          nextCompleted ? '자산·권한회수' : '회수상태취소',
          `${emp?.name ?? off.memberId} 퇴직 체크리스트 연동 — ${linkedAsset.id} (${linkedAsset.name}) 상태 [${linkedAsset.status}] 변경`
        );
      } else {
        appendAuditRow(
          db,
          actor.id,
          `${actor.name} (${actor.dept})`,
          '체크리스트점검',
          `${emp?.name ?? off.memberId} 퇴직 항목 [${task.title}] ${nextCompleted ? '완료' : '해제'}`
        );
      }

      const allCompleted = off.tasks.every((t) => t.completed);
      if (allCompleted) {
        off.status = '승인대기';
      } else {
        const today = new Date().toISOString().slice(0, 10);
        off.status = off.resignationDate < today ? '지연' : '진행중';
      }

      saveDatabase(db);
      res.json({ offboarding: off, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  // Admin: Add, Edit, Delete individual Offboarding checklist tasks
  router.post(
    '/api/offboardings/:id/tasks',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'OFFBOARDING_TASK_ANY')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const off = db.offboardings.find((o) => o.id === req.params.id);
      if (!off) {
        res.status(404).json({ code: 'NOT_FOUND', message: '퇴직 건을 찾을 수 없습니다.' });
        return;
      }
      if (off.status === '승인완료') {
        res.status(409).json({
          code: 'ALREADY_APPROVED',
          message: '최종 승인 완료된 퇴직 건에는 항목을 추가할 수 없습니다.',
        });
        return;
      }

      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const type = req.body?.type as TaskType;
      const validTypes: TaskType[] = [
        'ACCOUNT_REVOKE',
        'ASSET_RETURN',
        'HANDOVER',
        'NDA_SIGN',
      ];
      if (!title || !validTypes.includes(type)) {
        res.status(400).json({
          code: 'INVALID_TASK',
          message: '체크리스트 항목명과 유형을 올바르게 입력해 주세요.',
        });
        return;
      }

      const newTask: OffboardingTask = {
        id: `TSK-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        type,
        title,
        linkedAssetId: null,
        completed: false,
      };
      off.tasks.push(newTask);
      const today = new Date().toISOString().slice(0, 10);
      if (off.status === '승인대기') {
        off.status = off.resignationDate < today ? '지연' : '진행중';
      }

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '퇴직항목추가',
        `${off.id} 체크리스트 항목 추가: [${newTask.title}]`
      );
      saveDatabase(db);
      res.status(201).json({ task: newTask, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  router.put(
    '/api/offboardings/:id/tasks/:taskId',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'OFFBOARDING_TASK_ANY')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const off = db.offboardings.find((o) => o.id === req.params.id);
      if (!off) {
        res.status(404).json({ code: 'NOT_FOUND', message: '퇴직 건을 찾을 수 없습니다.' });
        return;
      }
      if (off.status === '승인완료') {
        res.status(409).json({
          code: 'ALREADY_APPROVED',
          message: '최종 승인 완료된 퇴직 건은 수정할 수 없습니다.',
        });
        return;
      }
      const task = off.tasks.find((t) => t.id === req.params.taskId);
      if (!task) {
        res.status(404).json({ code: 'TASK_NOT_FOUND', message: '체크리스트 항목을 찾을 수 없습니다.' });
        return;
      }

      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const type = req.body?.type as TaskType | undefined;
      const validTypes: TaskType[] = [
        'ACCOUNT_REVOKE',
        'ASSET_RETURN',
        'HANDOVER',
        'NDA_SIGN',
      ];
      if (!title) {
        res.status(400).json({ code: 'INVALID_TASK', message: '항목명을 입력해 주세요.' });
        return;
      }
      task.title = title;
      if (type && validTypes.includes(type)) {
        task.type = type;
      }

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '퇴직항목수정',
        `${off.id} 체크리스트 항목 수정 → [${task.title}]`
      );
      saveDatabase(db);
      res.json({ task, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  router.delete(
    '/api/offboardings/:id/tasks/:taskId',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'OFFBOARDING_TASK_ANY')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const off = db.offboardings.find((o) => o.id === req.params.id);
      if (!off) {
        res.status(404).json({ code: 'NOT_FOUND', message: '퇴직 건을 찾을 수 없습니다.' });
        return;
      }
      if (off.status === '승인완료') {
        res.status(409).json({
          code: 'ALREADY_APPROVED',
          message: '최종 승인 완료된 퇴직 건에서는 항목을 삭제할 수 없습니다.',
        });
        return;
      }

      const idx = off.tasks.findIndex((t) => t.id === req.params.taskId);
      if (idx === -1) {
        res.status(404).json({ code: 'TASK_NOT_FOUND', message: '체크리스트 항목을 찾을 수 없습니다.' });
        return;
      }
      if (off.tasks.length <= 1) {
        res.status(400).json({
          code: 'LAST_TASK_BLOCKED',
          message: '최소 1개 이상의 퇴직 보안 체크리스트 항목이 필요합니다.',
        });
        return;
      }

      const [removed] = off.tasks.splice(idx, 1);
      if (removed.linkedAssetId) {
        const asset = db.assets.find((a) => a.id === removed.linkedAssetId);
        if (asset && asset.status === '반납대기') {
          asset.status = '운용중';
        }
      }

      if (off.tasks.every((t) => t.completed)) {
        off.status = '승인대기';
      } else {
        const today = new Date().toISOString().slice(0, 10);
        off.status = off.resignationDate < today ? '지연' : '진행중';
      }

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '퇴직항목삭제',
        `${off.id} 체크리스트 항목 삭제: [${removed.title}]`
      );
      saveDatabase(db);
      res.json({ workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  router.post(
    '/api/offboardings/:id/approve',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'OFFBOARDING_APPROVE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const off = db.offboardings.find((o) => o.id === req.params.id);
      if (!off) {
        res.status(404).json({ code: 'NOT_FOUND', message: '퇴직 건을 찾을 수 없습니다.' });
        return;
      }
      if (off.status === '승인완료') {
        res.status(409).json({ code: 'ALREADY_APPROVED', message: '이미 최종 승인된 건입니다.' });
        return;
      }

      if (off.createdBy === actor.id && !db.tenant.allowOwnerSelfApprove) {
        res.status(403).json({
          code: 'SEPARATION_OF_DUTIES',
          message: '직무 분리 정책(BR-13)에 따라 등록자 본인은 최종 승인을 수행할 수 없습니다.',
        });
        return;
      }

      const emp = db.members.find((m) => m.id === off.memberId);
      const incomplete = off.tasks.filter((t) => !t.completed);
      if (incomplete.length > 0) {
        off.blockedAttempts = (off.blockedAttempts ?? 0) + 1;
        appendAuditRow(
          db,
          actor.id,
          `${actor.name} (${actor.dept})`,
          '퇴직승인차단',
          `${emp?.name ?? off.memberId}(${emp?.dept ?? '-'}) 미완료 통제 ${
            incomplete.length
          }건 잔여로 최종 퇴직 승인 차단 (누적 차단 ${off.blockedAttempts}회)`
        );
        saveDatabase(db);
        res.status(422).json({
          code: 'APPROVAL_BLOCKED',
          message: `보안 승인 차단: 미완료 통제 항목이 ${incomplete.length}건 남아있습니다. (차단 이력이 감사 체인에 기록되었습니다)`,
          blockedAttempts: off.blockedAttempts,
          workspace: buildWorkspaceSnapshot(db, actor.rbacRole),
        });
        return;
      }

      off.status = '승인완료';
      off.approvedBy = `${actor.name} (${actor.dept})`;
      off.approvedAt = new Date().toISOString();
      if (emp) emp.status = '퇴직완료';

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '최종퇴직승인',
        `${emp?.name ?? off.memberId}(${emp?.dept ?? '-'}) 모든 자산·계정 회수 서버 검증 완료 및 최종 퇴직 승인`
      );
      saveDatabase(db);
      res.json({ offboarding: off, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  return router;
}
