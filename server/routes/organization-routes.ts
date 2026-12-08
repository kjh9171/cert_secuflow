// 조직·멤버·부서 라우터: server.ts에서 분리한 조직 관리 도메인 묶음.
// 워크스페이스 스냅샷 조회, 임직원 등록·수정(권한·상태·부서 이동 이력), 부서 CRUD를 담당한다.
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import { hashPassword, toPublicMember } from '../auth.ts';
import { isPrismaEnabled } from '../prismaClient.ts';
import { updateAuthPassword } from '../repositories.ts';
import {
  appendAuditRow,
  buildWorkspaceSnapshot,
  canPerform,
  ensureDepartment,
  saveDatabase,
} from '../store.ts';
import type { PersistedDatabase } from '../store.ts';
import { sendForbidden } from '../http.ts';
import type { Department, Member, MemberStatus, RbacRole } from '../../src/shared/types.ts';

export interface OrganizationRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createOrganizationRouter(deps: OrganizationRouterDeps): express.Router {
  const { db, safeRequireAuth } = deps;
  const router = express.Router();

  router.get('/api/workspace', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    // P0 (S7): 인증된 직원의 역할로 스냅샷을 만들어, 비OWNER는 재무·파트너 데이터가 마스킹된다.
    res.json(buildWorkspaceSnapshot(db, req.currentMember!.rbacRole));
  });

  // Members
  router.post('/api/members', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'MEMBER_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const dept = typeof req.body?.dept === 'string' ? req.body.dept.trim() : '';
    const roleTitle =
      typeof req.body?.roleTitle === 'string' ? req.body.roleTitle.trim() : '';
    const rbacRole = req.body?.rbacRole as RbacRole;
    const validRoles: RbacRole[] = [
      'OWNER',
      'SECURITY_ADMIN',
      'ASSET_OWNER',
      'VIEWER',
      'AUDITOR',
    ];

    if (!name || !email || !dept || !roleTitle || !validRoles.includes(rbacRole)) {
      res.status(400).json({
        code: 'INVALID_INPUT',
        message: '이름, 이메일, 부서, 직무, 권한 등급을 모두 올바르게 입력해 주세요.',
      });
      return;
    }

    if (db.members.some((m) => m.email.toLowerCase() === email.toLowerCase())) {
      res.status(409).json({
        code: 'DUPLICATE_EMAIL',
        message: '이미 등록된 이메일 주소입니다.',
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 12) {
      res.status(400).json({
        code: 'WEAK_PASSWORD',
        message: '초기 비밀번호는 12자 이상이어야 합니다.',
      });
      return;
    }

    // P1 (조직·임직원 관리): 조직도 연결. 명시적 departmentId는 실존해야 하고,
    // 없으면 부서명을 기준으로 엔티티를 자동 생성해 연결한다.
    const requestedDeptId = typeof req.body?.departmentId === 'string' ? req.body.departmentId.trim() : '';
    let targetDept: Department;
    if (requestedDeptId) {
      const found = db.departments.find((d) => d.id === requestedDeptId);
      if (!found) {
        res.status(400).json({ code: 'DEPARTMENT_NOT_FOUND', message: '존재하지 않는 부서입니다.' });
        return;
      }
      targetDept = found;
    } else {
      targetDept = ensureDepartment(db, dept);
    }

    const nextNum = String(db.members.length + 1).padStart(2, '0');
    const newMember: Member = {
      id: `MEM-${nextNum}`,
      name,
      email,
      dept,
      roleTitle,
      rbacRole,
      status: '재직중',
      // P1: 입사 이력(추가 전용)과 조직도 연결
      departmentId: targetDept.id,
      history: [{ kind: 'onboard', at: Date.now(), to: dept }],
      passwordHash: hashPassword(password),
    };

    db.members.push(newMember);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '멤버등록',
      `신규 임직원 ${newMember.name}(${newMember.dept}) 등록 — 권한 등급 [${newMember.rbacRole}]`
    );
    saveDatabase(db);
    res.status(201).json({ member: toPublicMember(newMember), workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  // 멤버 정보 수정(관리자: MEMBER_WRITE) — 권한 등급·연락처·초기 비밀번호 변경 가능
  router.put('/api/members/:id', safeRequireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'MEMBER_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }

    const target = db.members.find((m) => m.id === req.params.id);
    if (!target) {
      res.status(404).json({ code: 'MEMBER_NOT_FOUND', message: '멤버를 찾을 수 없습니다.' });
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const dept = typeof req.body?.dept === 'string' ? req.body.dept.trim() : '';
    const roleTitle = typeof req.body?.roleTitle === 'string' ? req.body.roleTitle.trim() : '';
    const rbacRole = req.body?.rbacRole as RbacRole;
    const validRoles: RbacRole[] = [
      'OWNER',
      'SECURITY_ADMIN',
      'ASSET_OWNER',
      'VIEWER',
      'AUDITOR',
    ];
    const status = typeof req.body?.status === 'string' ? req.body.status.trim() : '';

    if (!name || !email || !dept || !roleTitle || !validRoles.includes(rbacRole)) {
      res.status(400).json({
        code: 'INVALID_INPUT',
        message: '이름, 이메일, 부서, 직무, 권한 등급을 모두 올바르게 입력해 주세요.',
      });
      return;
    }
    if (status && !['재직중', '퇴직진행', '퇴직완료'].includes(status)) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '올바른 재직 상태가 아닙니다.' });
      return;
    }
    if (db.members.some((m) => m.id !== target.id && m.email.toLowerCase() === email.toLowerCase())) {
      res.status(409).json({
        code: 'DUPLICATE_EMAIL',
        message: '이미 등록된 이메일 주소입니다.',
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password) {
      if (password.length < 12) {
        res.status(400).json({
          code: 'WEAK_PASSWORD',
          message: '초기 비밀번호는 12자 이상이어야 합니다.',
        });
        return;
      }
      const passwordHash = hashPassword(password);
      // Prisma 경로: DB 계정에 먼저 반영하고, 실패하면 메모리도 바꾸지 않는다.
      if (isPrismaEnabled()) {
        try {
          await updateAuthPassword(target.id, passwordHash, {
            mustChangePassword: true,
            incrementTokenVersion: true,
          });
        } catch (err) {
          console.error('[SecuFlow] 관리자 비밀번호 재발급 저장 실패:', err);
          res.status(503).json({
            code: 'STATE_WRITE_FAILED',
            message: '비밀번호를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
          });
          return;
        }
      }
      target.passwordHash = passwordHash;
      // 관리자가 재발급한 비밀번호도 임시 자격증명이므로 변경을 강제한다.
      target.mustChangePassword = true;
      target.tokenVersion = (target.tokenVersion ?? 0) + 1; // 대상 계정의 기존 세션을 즉시 폐기한다
    }

    // P1 (임직원 이력): 수정 전 값을 먼저 확보(이벤트 기록용)
    const oldRole = target.rbacRole;
    const oldStatus: MemberStatus = target.status;
    if (!target.history) target.history = [];

    // P0 (S5) 자기승인 방지: 본인 계정의 권한 등급·재직 상태 변경은 차단한다.
    // (승인과 실제 권한/상태 변경 분리 — 요청자=대상자일 때 403)
    const roleChanged = rbacRole !== target.rbacRole;
    const statusChanged = Boolean(status) && (status as MemberStatus) !== target.status;
    if ((roleChanged || statusChanged) && actor.id === target.id) {
      res.status(403).json({
        code: 'SELF_APPROVAL_BLOCKED',
        message: '본인 계정의 권한·상태 변경은 불가합니다. 다른 관리자가 처리해 주세요.',
      });
      return;
    }

    // P1 (조직·임직원 관리): 부서 이동 감지. departmentId 지정 시 실존 부어야 하고,
    // 없으면 dept 문자열이 바뀌면 해당 이름 기준으로 부서를 생성·연결한다.
    const requestedDeptId = typeof req.body?.departmentId === 'string' ? req.body.departmentId.trim() : '';
    const oldDeptName = target.dept;
    let newDeptId: string | undefined;
    if (requestedDeptId) {
      const found = db.departments.find((d) => d.id === requestedDeptId);
      if (!found) {
        res.status(400).json({ code: 'DEPARTMENT_NOT_FOUND', message: '존재하지 않는 부서입니다.' });
        return;
      }
      newDeptId = found.id;
    } else if (dept !== target.dept) {
      newDeptId = ensureDepartment(db, dept).id;
    } else if (target.departmentId) {
      newDeptId = target.departmentId;
    }

    const transferred = Boolean(newDeptId && newDeptId !== target.departmentId);
    if (transferred) {
      const newDeptObj = db.departments.find((d) => d.id === newDeptId);
      if (!target.history) target.history = [];
      target.history.push({ kind: 'transfer', at: Date.now(), from: oldDeptName, to: newDeptObj?.name ?? dept });
    }

    target.name = name;
    target.email = email;
    target.dept = dept;
    target.roleTitle = roleTitle;
    target.rbacRole = rbacRole;
    if (status) target.status = status as Member['status'];

    // P1: 조직도 연결 갱신(이동 전후 어느 쪽이어야 실제 상태가 바뀜)
    if (newDeptId) target.departmentId = newDeptId;

    // P1: 권한·상태 변경 이력(추가 전용) — 이전 값은 수정 전에 확보해야 한다
    if (roleChanged) {
      target.history?.push({ kind: 'role_change', at: Date.now(), from: oldRole, to: rbacRole });
    }
    if (statusChanged) {
      target.history?.push({ kind: 'status_change', at: Date.now(), from: oldStatus, to: status as MemberStatus });
    }

    saveDatabase(db);
    if (transferred) {
      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '부서이동',
        `임직원 ${target.name} 부서 이동: ${oldDeptName} → ${target.dept}`
      );
    }
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '멤버수정',
      `임직원 ${target.name}(${target.dept}) 정보 수정 — 권한 등급 [${target.rbacRole}]`
    );
    res.json({ member: toPublicMember(target), workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  // P1 (조직·임직원 관리): 부서 CRUD — 조직도 관리(쓰기: MEMBER_WRITE=OWNER 전용)
  router.get('/api/departments', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    // 부서명은 민감정보가 아니므로 전 역할 조회 허용(인증만 필요)
    res.json({ departments: db.departments });
  });

  router.post('/api/departments', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'MEMBER_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const parentId = typeof req.body?.parentId === 'string' ? req.body.parentId.trim() : '';
    if (!name) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '부서명을 입력해 주세요.' });
      return;
    }
    if (db.departments.some((d) => d.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({ code: 'DUPLICATE_DEPARTMENT', message: '같은 이름의 부서가 이미 존재합니다.' });
      return;
    }
    if (parentId && !db.departments.some((d) => d.id === parentId)) {
      res.status(400).json({ code: 'DEPARTMENT_PARENT_NOT_FOUND', message: '상위 부서가 존재하지 않습니다.' });
      return;
    }
    const dept = ensureDepartment(db, name); // 중복 검사는 위에서 완료(신규 생성 경로)
    dept.parentId = parentId || null;
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '부서생성', `새 부서 "${name}" 생성`);
    res.status(201).json({ department: dept });
  });

  router.put('/api/departments/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'MEMBER_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }
    const target = db.departments.find((d) => d.id === req.params.id);
    if (!target) {
      res.status(404).json({ code: 'DEPARTMENT_NOT_FOUND', message: '부서를 찾을 수 없습니다.' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const parentId = typeof req.body?.parentId === 'string' ? req.body.parentId.trim() : null;
    if (name && name.toLowerCase() !== target.name.toLowerCase() && db.departments.some((d) => d.id !== target.id && d.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({ code: 'DUPLICATE_DEPARTMENT', message: '같은 이름의 부서가 이미 존재합니다.' });
      return;
    }
    // 순환 참조(자기 자신을 상위 부서로 지정) 차단
    if (parentId && parentId === target.id) {
      res.status(400).json({ code: 'CIRCULAR_PARENT', message: '부서는 자기 자신을 상위 부서로 지정할 수 없습니다.' });
      return;
    }
    if (parentId && !db.departments.some((d) => d.id === parentId)) {
      res.status(400).json({ code: 'DEPARTMENT_PARENT_NOT_FOUND', message: '상위 부서가 존재하지 않습니다.' });
      return;
    }
    const changes: string[] = [];
    if (name) {
      changes.push(`이름 "${target.name}" → "${name}"`);
      target.name = name;
    }
    if (parentId !== undefined) {
      changes.push(`상위 부서 ${target.parentId ?? '(없음)'} → ${parentId ?? '(없음)'}`);
      target.parentId = parentId;
    }
    if (changes.length === 0) {
      res.status(400).json({ code: 'INVALID_INPUT', message: '변경할 항목이 없습니다.' });
      return;
    }
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '부서수정', `부서 "${target.name}" 수정 — ${changes.join(', ')}`);
    res.json({ department: target });
  });

  router.delete('/api/departments/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'MEMBER_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }
    const target = db.departments.find((d) => d.id === req.params.id);
    if (!target) {
      res.status(404).json({ code: 'DEPARTMENT_NOT_FOUND', message: '부서를 찾을 수 없습니다.' });
      return;
    }
    // 임직원 또는 자식 부서 연결이 있으면 삭제 불가(데이터 무결성 보호)
    if (db.members.some((m) => m.departmentId === target.id)) {
      res.status(409).json({ code: 'DEPARTMENT_IN_USE', message: '해당 부서에 배정된 임직원이 있어 삭제할 수 없습니다.' });
      return;
    }
    if (db.departments.some((d) => d.parentId === target.id)) {
      res.status(409).json({ code: 'DEPARTMENT_IN_USE', message: '해당 부서를 상위 부서로 참조하는 자식 부서가 있어 삭제할 수 없습니다.' });
      return;
    }
    db.departments = db.departments.filter((d) => d.id !== target.id);
    saveDatabase(db);
    appendAuditRow(db, actor.id, `${actor.name} (${actor.dept})`, '부서삭제', `부서 "${target.name}" 삭제`);
    res.json({ ok: true });
  });

  // 멤버 삭제(관리자): 조직 · 멤버 허브에서 등록 삭제
  router.delete('/api/members/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'MEMBER_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }

    const idx = db.members.findIndex((m) => m.id === req.params.id);
    if (idx < 0) {
      res.status(404).json({ code: 'MEMBER_NOT_FOUND', message: '멤버를 찾을 수 없습니다.' });
      return;
    }

    const removed = db.members[idx];
    db.members.splice(idx, 1);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '멤버삭제',
      `임직원 ${removed.name}(${removed.dept}) 등록 삭제`
    );
    saveDatabase(db);
    res.json({ ok: true, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  return router;
}
