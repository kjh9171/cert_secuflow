// 자산·섀도우 IT 라우터: server.ts에서 분리한 정보자산 도메인 묶음.
// 정보자산 등록·수정(위험도 재계산, 퇴직 연동), 섀도우 IT 등록·보안성 검토·통제 조치를 담당한다.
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
  AssetCategory,
  AssetStatus,
  CiaGrade,
  Member,
  ShadowItCategory,
  ShadowItSource,
} from '../../src/shared/types.ts';

export interface AssetShadowItRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createAssetShadowItRouter(deps: AssetShadowItRouterDeps): express.Router {
  const { db, safeRequireAuth } = deps;
  const router = express.Router();

  // Assets
  router.post('/api/assets', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'ASSET_WRITE_ANY')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const category = req.body?.category as AssetCategory;
    const cia = req.body?.cia as CiaGrade;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';
    const location =
      typeof req.body?.location === 'string' ? req.body.location.trim() : '';
    const ownerId =
      typeof req.body?.ownerId === 'string' && req.body.ownerId.trim()
        ? req.body.ownerId.trim()
        : null;

    const validCats: AssetCategory[] = [
      '하드웨어',
      '클라우드/SaaS',
      '소프트웨어',
      '네트워크/보안',
      '문서/데이터',
    ];
    const validCia: CiaGrade[] = ['상', '중', '하'];

    if (!validCats.includes(category) || !validCia.includes(cia) || !name || !serial || !location) {
      res.status(400).json({
        code: 'INVALID_ASSET',
        message: '자산 분류, CIA 등급, 자산명, 시리얼, 장소를 정확히 입력해 주세요.',
      });
      return;
    }

    if (ownerId && !db.members.some((m) => m.id === ownerId)) {
      res.status(400).json({
        code: 'OWNER_NOT_FOUND',
        message: '선택한 책임자를 찾을 수 없습니다.',
      });
      return;
    }

    const maxSeq = db.assets.reduce((max, a) => {
      const m = a.id.match(/(\d+)$/);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);
    const newId = `${db.tenant.docPrefix}-${String(maxSeq + 1).padStart(4, '0')}`;
    const today = new Date().toISOString().slice(0, 10);

    const asset = {
      id: newId,
      category,
      name,
      serial,
      location,
      ownerId,
      cia,
      status: '운용중' as const,
      acquiredAt: today,
      threat: db.tenant.defaultThreat,
      treatment: '위험감소' as const,
      mappedControl: '1.2.1 정보자산 식별',
    };

    db.assets.unshift(asset);
    const ownerName = ownerId
      ? db.members.find((m) => m.id === ownerId)?.name ?? ownerId
      : '미지정';
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '신규자산등록',
      `${asset.id} (${asset.name}) 등록 완료 — CIA [${asset.cia}], 책임자 [${ownerName}]`
    );
    saveDatabase(db);
    res.status(201).json({ asset, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  router.patch('/api/assets/:id', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    const asset = db.assets.find((a) => a.id === req.params.id);
    if (!asset) {
      res.status(404).json({ code: 'NOT_FOUND', message: '자산을 찾을 수 없습니다.' });
      return;
    }

    const isOwner = asset.ownerId === actor.id;
    if (
      !canPerform(actor.rbacRole, 'ASSET_WRITE_ANY') &&
      !canPerform(actor.rbacRole, 'ASSET_WRITE_OWN', isOwner)
    ) {
      sendForbidden(res, '보안관리자 또는 해당 자산 책임자');
      return;
    }

    const changes: string[] = [];
    if ('ownerId' in req.body) {
      const nextOwnerId =
        typeof req.body.ownerId === 'string' && req.body.ownerId.trim()
          ? req.body.ownerId.trim()
          : null;
      if (nextOwnerId && !db.members.some((m) => m.id === nextOwnerId)) {
        res.status(400).json({ code: 'INVALID_OWNER', message: '유효하지 않은 책임자입니다.' });
        return;
      }
      asset.ownerId = nextOwnerId;
      const ownerName = nextOwnerId
        ? db.members.find((m) => m.id === nextOwnerId)?.name ?? nextOwnerId
        : '미지정';
      changes.push(`책임자 → ${ownerName}`);
    }

    if (typeof req.body?.status === 'string') {
      const nextStatus = req.body.status as AssetStatus;
      const validStatuses: AssetStatus[] = ['운용중', '반납대기', '가용(보관)', '폐기'];
      if (!validStatuses.includes(nextStatus)) {
        res.status(400).json({ code: 'INVALID_STATUS', message: '유효하지 않은 자산 상태입니다.' });
        return;
      }
      asset.status = nextStatus;
      if (nextStatus === '가용(보관)') {
        for (const off of db.offboardings) {
          for (const t of off.tasks) {
            if (t.linkedAssetId === asset.id && !t.completed) {
              t.completed = true;
              t.completedAt = new Date().toISOString();
              t.completedBy = actor.id;
            }
          }
          if (
            off.status !== '승인완료' &&
            off.tasks.length > 0 &&
            off.tasks.every((t) => t.completed)
          ) {
            off.status = '승인대기';
          }
        }
      }
      if (nextStatus === '폐기' && typeof req.body?.disposalReason === 'string') {
        asset.disposalReason = req.body.disposalReason.trim();
      }
      changes.push(`상태 → ${nextStatus}`);
    }

    if (typeof req.body?.cia === 'string' && ['상', '중', '하'].includes(req.body.cia)) {
      asset.cia = req.body.cia as CiaGrade;
      changes.push(`CIA → ${asset.cia}`);
    }

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '정보자산변경',
      `${asset.id} (${asset.name}) 변경: ${changes.join(', ') || '속성 갱신'}`
    );
    saveDatabase(db);
    res.json({ asset, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  // Shadow IT Discovery & Governance
  router.post('/api/shadow-it', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'SHADOW_IT_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const appName =
      typeof req.body?.appName === 'string' ? req.body.appName.trim() : '';
    const category = req.body?.category as ShadowItCategory;
    const discoveredVia = req.body?.discoveredVia as ShadowItSource;
    const userId =
      typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    const riskLevel = req.body?.riskLevel as CiaGrade;
    const dataExposure =
      typeof req.body?.dataExposure === 'string'
        ? req.body.dataExposure.trim()
        : '';

    const validCats: ShadowItCategory[] = [
      '생성형 AI',
      '협업 SaaS',
      '클라우드/스토리지',
      '원격/개발도구',
    ];
    const validSources: ShadowItSource[] = [
      '방화벽 로그',
      '법인카드 내역',
      'SSO 감사',
      'EDR 탐지',
    ];
    const user = db.members.find((m) => m.id === userId);

    if (
      !appName ||
      !validCats.includes(category) ||
      !validSources.includes(discoveredVia) ||
      !user ||
      !['상', '중', '하'].includes(riskLevel) ||
      !dataExposure
    ) {
      res.status(400).json({
        code: 'INVALID_SHADOW_IT',
        message: '서비스명, 분류, 탐지 경로, 사용자, 위험도, 노출 우려 내역을 모두 입력해 주세요.',
      });
      return;
    }

    const nextNum = String(db.shadowIts.length + 1).padStart(3, '0');
    const item = {
      id: `SHW-${nextNum}`,
      appName,
      category,
      discoveredVia,
      userId: user.id,
      dept: user.dept,
      riskLevel,
      dataExposure,
      status: '미승인(탐지)' as const,
      detectedAt: new Date().toISOString().slice(0, 10),
      linkedAssetId: null,
    };

    db.shadowIts.unshift(item);
    // If user is currently in offboarding, automatically add revocation task
    const activeOff = db.offboardings.find(
      (o) => o.memberId === user.id && o.status !== '승인완료'
    );
    if (activeOff) {
      activeOff.tasks.push({
        id: `TSK-${Date.now()}-shw`,
        type: 'ACCOUNT_REVOKE',
        title: `섀도우 IT 계정 해지: ${item.appName} (${item.id})`,
        linkedAssetId: null,
        linkedShadowItId: item.id,
        completed: false,
      });
      if (activeOff.status === '승인대기') {
        activeOff.status = '진행중';
      }
    }

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '섀도우IT등록',
      `비인가 서비스 [${item.id}] ${item.appName} 탐지 등록 (사용자: ${user.name}/${user.dept})`
    );
    saveDatabase(db);
    res.status(201).json({ item, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  router.patch(
    '/api/shadow-it/:id/action',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'SHADOW_IT_WRITE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const item = db.shadowIts.find((s) => s.id === req.params.id);
      if (!item) {
        res.status(404).json({ code: 'NOT_FOUND', message: '섀도우 IT 항목을 찾을 수 없습니다.' });
        return;
      }

      const action = String(req.body?.action || '').toUpperCase();
      const today = new Date().toISOString().slice(0, 10);

      if (action === 'PROMOTE') {
        if (item.status === '공식편입' && item.linkedAssetId) {
          res.status(409).json({
            code: 'ALREADY_PROMOTED',
            message: '이미 공식 정보자산으로 편입된 항목입니다.',
          });
          return;
        }
        const maxSeq = db.assets.reduce((max, a) => {
          const m = a.id.match(/(\d+)$/);
          return m ? Math.max(max, Number(m[1])) : max;
        }, 0);
        const newAssetId = `${db.tenant.docPrefix}-${String(maxSeq + 1).padStart(4, '0')}`;
        const owner = db.members.find((m) => m.id === item.userId);
        const isOffboardingUser = owner && owner.status === '퇴직진행';

        const promotedAsset = {
          id: newAssetId,
          category: '클라우드/SaaS' as const,
          name: `${item.appName} [섀도우IT 편입]`,
          serial: `SHW-${item.id}`,
          location: `클라우드 / ${item.dept}`,
          ownerId: item.userId,
          cia: item.riskLevel,
          status: (isOffboardingUser ? '반납대기' : '운용중') as AssetStatus,
          acquiredAt: today,
          threat: db.tenant.defaultThreat,
          treatment: '위험감소' as const,
          mappedControl: '1.2.1 정보자산 식별',
        };
        db.assets.unshift(promotedAsset);
        item.status = '공식편입';
        item.linkedAssetId = promotedAsset.id;
        item.resolvedAt = today;

        // Update any linked offboarding task to track the newly promoted asset ID
        for (const off of db.offboardings) {
          if (off.memberId === item.userId && off.status !== '승인완료') {
            const existingTask = off.tasks.find((t) => t.linkedShadowItId === item.id);
            if (existingTask) {
              existingTask.linkedAssetId = promotedAsset.id;
              existingTask.title = `연동 자산 회수/반납: ${promotedAsset.name} (${promotedAsset.id})`;
            } else {
              off.tasks.push({
                id: `TSK-${Date.now()}-prm`,
                type: 'ACCOUNT_REVOKE',
                title: `연동 자산 회수/반납: ${promotedAsset.name} (${promotedAsset.id})`,
                linkedAssetId: promotedAsset.id,
                linkedShadowItId: item.id,
                completed: false,
              });
            }
          }
        }

        appendAuditRow(
          db,
          actor.id,
          `${actor.name} (${actor.dept})`,
          '섀도우IT자산편입',
          `${item.id} (${item.appName}) → 공식 정보자산 [${promotedAsset.id}] 편입 및 책임자(${owner?.name ?? '-'}) 연동`
        );
      } else if (action === 'BLOCK') {
        item.status = '차단완료';
        item.resolvedAt = today;
        for (const off of db.offboardings) {
          if (off.status === '승인완료') continue;
          for (const t of off.tasks) {
            if (t.linkedShadowItId === item.id && !t.completed) {
              t.completed = true;
              t.completedAt = new Date().toISOString();
              t.completedBy = actor.id;
            }
          }
          if (off.tasks.length > 0 && off.tasks.every((t) => t.completed)) {
            off.status = '승인대기';
          }
        }
        appendAuditRow(
          db,
          actor.id,
          `${actor.name} (${actor.dept})`,
          '섀도우IT차단',
          `비인가 서비스 [${item.id}] ${item.appName} 접근 차단 및 계정 회수 완료`
        );
      } else if (action === 'REVIEW') {
        item.status = '검토중';
        appendAuditRow(
          db,
          actor.id,
          `${actor.name} (${actor.dept})`,
          '섀도우IT검토',
          `${item.id} (${item.appName}) 보안성 검토 상태로 전환`
        );
      } else {
        res.status(400).json({ code: 'INVALID_ACTION', message: '유효하지 않은 섀도우 IT 조치입니다.' });
        return;
      }

      saveDatabase(db);
      res.json({ item, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  return router;
}
