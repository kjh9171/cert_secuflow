// 설계 파트너·비즈니스 라우터: server.ts에서 분리한 GTM·재무 도메인 묶음.
// 설계 파트너 원장(Prisma CRM 연동)과 C5 요금제·C9 재무 가정·파트너 기반 자동 교정을 담당한다.
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import {
  appendAuditRow,
  buildWorkspaceSnapshot,
  calibrateBusinessPlanFromPartners,
  canPerform,
  recalculateBusinessFinancials,
  saveDatabase,
} from '../store.ts';
import type { PersistedDatabase } from '../store.ts';
import { deleteDesignPartner, upsertDesignPartner } from '../repositories.ts';
import { isPrismaEnabled } from '../prismaClient.ts';
import { sendForbidden } from '../http.ts';
import type {
  DesignPartner,
  Member,
  PartnerPilotStage,
  PartnerSegment,
  PricingTierId,
} from '../../src/shared/types.ts';

export interface PartnerBusinessRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createPartnerBusinessRouter(deps: PartnerBusinessRouterDeps): express.Router {
  const { db, safeRequireAuth } = deps;
  const router = express.Router();

  router.post('/api/partners', safeRequireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'PARTNER_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const companyName =
      typeof req.body?.companyName === 'string' ? req.body.companyName.trim().slice(0, 100) : '';
    const contactRole =
      typeof req.body?.contactRole === 'string' ? req.body.contactRole.trim().slice(0, 80) : '';
    const interviewSummary =
      typeof req.body?.interviewSummary === 'string'
        ? req.body.interviewSummary.trim().slice(0, 1500)
        : '';

    const validSegments: PartnerSegment[] = [
      'IT·SaaS (30~100명)',
      '핀테크·스타트업 (100~300명)',
      '인증 컨설팅 파트너',
      '공공·금융 협력사',
    ];
    const segment: PartnerSegment = validSegments.includes(req.body?.segment as PartnerSegment)
      ? (req.body.segment as PartnerSegment)
      : 'IT·SaaS (30~100명)';

    const validStages: PartnerPilotStage[] = [
      '인터뷰대기',
      '파일럿진행',
      '가치검증완료',
      '유료전환확정',
    ];
    const stage: PartnerPilotStage = validStages.includes(req.body?.stage as PartnerPilotStage)
      ? (req.body.stage as PartnerPilotStage)
      : '파일럿진행';

    const validTiers: PricingTierId[] = ['starter', 'growth', 'business', 'enterprise'];
    const targetTier: PricingTierId = validTiers.includes(req.body?.targetTier as PricingTierId)
      ? (req.body.targetTier as PricingTierId)
      : 'growth';

    if (!companyName || !contactRole) {
      res.status(400).json({
        code: 'INVALID_PARTNER',
        message: '파트너 기업명과 담당자 직책을 입력해 주세요.',
      });
      return;
    }

    const tierCfg = db.businessPlan.pricingTiers.find((t) => t.id === targetTier);
    const baselineTierPriceManwon = tierCfg?.baselinePriceManwon ?? 45;
    const rawWtp = Number(req.body?.wtpMonthlyManwon);
    const wtpMonthlyManwon =
      Number.isFinite(rawWtp) && rawWtp >= 0 ? Math.min(5000, Math.round(rawWtp)) : baselineTierPriceManwon;
    const rawHeadcount = Number(req.body?.headcount);
    const headcount = Number.isFinite(rawHeadcount) && rawHeadcount >= 1 ? Math.round(rawHeadcount) : 50;
    const rawScore = Number(req.body?.valueValidationScore);
    const valueValidationScore = ([1, 2, 3, 4, 5].includes(rawScore) ? rawScore : 4) as
      | 1
      | 2
      | 3
      | 4
      | 5;

    const maxNum = db.designPartners.reduce((max, p) => {
      const m = p.id.match(/(\d+)$/);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);

    const partner: DesignPartner = {
      id: `PRT-${String(maxNum + 1).padStart(2, '0')}`,
      companyName,
      segment,
      headcount,
      contactRole,
      stage,
      targetTier,
      wtpMonthlyManwon,
      baselineTierPriceManwon,
      offboardingCasesTested: Math.max(0, Math.round(Number(req.body?.offboardingCasesTested) || 0)),
      approvalBlocksTriggered: Math.max(
        0,
        Math.round(Number(req.body?.approvalBlocksTriggered) || 0)
      ),
      preventedLeakRisks: Math.max(0, Math.round(Number(req.body?.preventedLeakRisks) || 0)),
      avgTimeSavedHours: Math.max(
        0,
        Number((Number(req.body?.avgTimeSavedHours) || 3.0).toFixed(1))
      ),
      valueValidationScore,
      interviewSummary:
        interviewSummary || '퇴직 승인 차단 기능 데모 및 미회수 계정 예방 효과 인터뷰 진행 중',
      keyObjectionOrRequest:
        typeof req.body?.keyObjectionOrRequest === 'string'
          ? req.body.keyObjectionOrRequest.trim().slice(0, 400)
          : '',
      lastInterviewAt: new Date().toISOString().slice(0, 10),
    };

    // Prisma 경로: 운영사 CRM 원장에 먼저 기록하고, 실패하면 메모리도 바꾸지 않는다.
    if (isPrismaEnabled()) {
      try {
        await upsertDesignPartner(partner);
      } catch (err) {
        console.error('[SecuFlow] 설계 파트너 저장 실패:', err);
        res.status(503).json({ code: 'STATE_WRITE_FAILED', message: '파트너를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.' });
        return;
      }
    }
    db.designPartners.push(partner);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '설계파트너등록',
      `[${partner.id}] ${partner.companyName} (${partner.stage} · WTP 월 ${partner.wtpMonthlyManwon}만 원) 등록`
    );
    saveDatabase(db);
    res.status(201).json({ partner, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  router.patch('/api/partners/:id', safeRequireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'PARTNER_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const partner = db.designPartners.find((p) => p.id === req.params.id);
    if (!partner) {
      res.status(404).json({ code: 'NOT_FOUND', message: '설계 파트너를 찾을 수 없습니다.' });
      return;
    }
    // Prisma 저장 실패 시 메모리 변경을 되돌리기 위한 스냅샷
    const partnerBefore = { ...partner };

    const validStages: PartnerPilotStage[] = [
      '인터뷰대기',
      '파일럿진행',
      '가치검증완료',
      '유료전환확정',
    ];
    const validTiers: PricingTierId[] = ['starter', 'growth', 'business', 'enterprise'];

    if (typeof req.body?.stage === 'string' && validStages.includes(req.body.stage as PartnerPilotStage)) {
      partner.stage = req.body.stage as PartnerPilotStage;
    }
    if (typeof req.body?.targetTier === 'string' && validTiers.includes(req.body.targetTier as PricingTierId)) {
      partner.targetTier = req.body.targetTier as PricingTierId;
      const tierCfg = db.businessPlan.pricingTiers.find((t) => t.id === partner.targetTier);
      if (tierCfg) partner.baselineTierPriceManwon = tierCfg.baselinePriceManwon;
    }
    if (req.body?.wtpMonthlyManwon !== undefined) {
      const val = Number(req.body.wtpMonthlyManwon);
      if (Number.isFinite(val) && val >= 0) {
        partner.wtpMonthlyManwon = Math.min(5000, Math.round(val));
      }
    }
    if (req.body?.offboardingCasesTested !== undefined) {
      const val = Number(req.body.offboardingCasesTested);
      if (Number.isFinite(val) && val >= 0) partner.offboardingCasesTested = Math.round(val);
    }
    if (req.body?.approvalBlocksTriggered !== undefined) {
      const val = Number(req.body.approvalBlocksTriggered);
      if (Number.isFinite(val) && val >= 0) partner.approvalBlocksTriggered = Math.round(val);
    }
    if (req.body?.preventedLeakRisks !== undefined) {
      const val = Number(req.body.preventedLeakRisks);
      if (Number.isFinite(val) && val >= 0) partner.preventedLeakRisks = Math.round(val);
    }
    if (req.body?.avgTimeSavedHours !== undefined) {
      const val = Number(req.body.avgTimeSavedHours);
      if (Number.isFinite(val) && val >= 0) partner.avgTimeSavedHours = Number(val.toFixed(1));
    }
    if ([1, 2, 3, 4, 5].includes(Number(req.body?.valueValidationScore))) {
      partner.valueValidationScore = Number(req.body.valueValidationScore) as 1 | 2 | 3 | 4 | 5;
    }
    if (typeof req.body?.interviewSummary === 'string') {
      partner.interviewSummary = req.body.interviewSummary.trim().slice(0, 1500);
    }
    if (typeof req.body?.keyObjectionOrRequest === 'string') {
      partner.keyObjectionOrRequest = req.body.keyObjectionOrRequest.trim().slice(0, 400);
    }
    partner.lastInterviewAt = new Date().toISOString().slice(0, 10);

    if (isPrismaEnabled()) {
      try {
        await upsertDesignPartner(partner);
      } catch (err) {
        Object.assign(partner, partnerBefore); // 부분 반영 방지
        console.error('[SecuFlow] 설계 파트너 갱신 실패:', err);
        res.status(503).json({ code: 'STATE_WRITE_FAILED', message: '파트너를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.' });
        return;
      }
    }
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '설계파트너갱신',
      `[${partner.id}] ${partner.companyName} 상태=${partner.stage}, 차단실증=${partner.approvalBlocksTriggered}회, WTP=${partner.wtpMonthlyManwon}만 원`
    );
    saveDatabase(db);
    res.json({ partner, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  router.delete('/api/partners/:id', safeRequireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'PARTNER_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const idx = db.designPartners.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ code: 'NOT_FOUND', message: '설계 파트너를 찾을 수 없습니다.' });
      return;
    }
    // Prisma 경로: DB 삭제가 성공한 뒤에만 메모리에서 제거한다.
    if (isPrismaEnabled()) {
      try {
        await deleteDesignPartner(db.designPartners[idx].id);
      } catch (err) {
        console.error('[SecuFlow] 설계 파트너 삭제 실패:', err);
        res.status(503).json({ code: 'STATE_WRITE_FAILED', message: '파트너를 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.' });
        return;
      }
    }
    const [removed] = db.designPartners.splice(idx, 1);

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '설계파트너삭제',
      `[${removed.id}] ${removed.companyName} 파트너 기록 삭제`
    );
    saveDatabase(db);
    res.json({ workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  router.put('/api/business/pricing', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'BUSINESS_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const updates = Array.isArray(req.body?.tiers) ? req.body.tiers : [];
    for (const u of updates) {
      const tier = db.businessPlan.pricingTiers.find((t) => t.id === u?.id);
      if (!tier) continue;
      const price = Number(u.calibratedPriceManwon);
      if (Number.isFinite(price) && price >= 1 && price <= 5000) {
        tier.calibratedPriceManwon = Math.round(price);
      }
      if (typeof u.calibrationNote === 'string' && u.calibrationNote.trim()) {
        tier.calibrationNote = u.calibrationNote.trim().slice(0, 300);
      }
    }

    db.businessPlan.lastCalibratedAt = new Date().toISOString();
    if (typeof req.body?.calibrationSourceNote === 'string' && req.body.calibrationSourceNote.trim()) {
      db.businessPlan.calibrationSourceNote = req.body.calibrationSourceNote.trim().slice(0, 300);
    }
    db.businessPlan = recalculateBusinessFinancials(db.businessPlan);

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      'C5요금제교정',
      `C5 요금제 교정 단가 업데이트: ${db.businessPlan.pricingTiers
        .map((t) => `${t.name}=${t.calibratedPriceManwon}만원`)
        .join(', ')}`
    );
    saveDatabase(db);
    res.json({ businessPlan: db.businessPlan, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  router.put('/api/business/financials', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'BUSINESS_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    if (req.body?.monthlyChurnPct !== undefined) {
      const churn = Number(req.body.monthlyChurnPct);
      if (Number.isFinite(churn) && churn >= 0 && churn <= 25) {
        db.businessPlan.monthlyChurnPct = Number(churn.toFixed(1));
      }
    }
    if (req.body?.targetPilotConversionPct !== undefined) {
      const conv = Number(req.body.targetPilotConversionPct);
      if (Number.isFinite(conv) && conv >= 5 && conv <= 100) {
        db.businessPlan.targetPilotConversionPct = Math.round(conv);
      }
    }
    if (Array.isArray(req.body?.financialYears)) {
      for (const y of req.body.financialYears) {
        const fy = db.businessPlan.financialYears.find((item) => item.year === Number(y?.year));
        if (!fy) continue;
        if (y.customers) {
          for (const tierKey of ['starter', 'growth', 'business', 'enterprise'] as const) {
            const count = Number(y.customers[tierKey]);
            if (Number.isFinite(count) && count >= 0 && count <= 5000) {
              fy.customers[tierKey] = Math.round(count);
            }
          }
        }
        if (y.annualCostManwon !== undefined) {
          const cost = Number(y.annualCostManwon);
          if (Number.isFinite(cost) && cost >= 0 && cost <= 1000000) {
            fy.annualCostManwon = Math.round(cost);
          }
        }
      }
    }

    db.businessPlan = recalculateBusinessFinancials(db.businessPlan);
    const y3 = db.businessPlan.financialYears.find((y) => y.year === 3);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      'C9재무갱신',
      `C9 재무 가정 갱신 (월 이탈률 ${db.businessPlan.monthlyChurnPct}%, 3년차 예상 ARR ${y3?.calibratedArrManwon.toLocaleString()}만 원)`
    );
    saveDatabase(db);
    res.json({ businessPlan: db.businessPlan, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  router.post('/api/business/calibrate', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'BUSINESS_WRITE')) {
      sendForbidden(res, 'Owner 또는 보안관리자');
      return;
    }

    const note =
      typeof req.body?.sourceNote === 'string' && req.body.sourceNote.trim()
        ? req.body.sourceNote.trim().slice(0, 300)
        : undefined;
    db.businessPlan = calibrateBusinessPlanFromPartners(
      db.businessPlan,
      db.designPartners,
      note
    );

    const y1 = db.businessPlan.financialYears.find((y) => y.year === 1);
    const y3 = db.businessPlan.financialYears.find((y) => y.year === 3);
    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      'C5_C9인터뷰교정',
      `설계 파트너 ${db.designPartners.length}곳 WTP 평균으로 C5 요금제 및 C9 재무표 자동 교정 (1년차 ARR ${y1?.calibratedArrManwon.toLocaleString()}만 원, 3년차 ARR ${y3?.calibratedArrManwon.toLocaleString()}만 원)`
    );
    saveDatabase(db);
    res.json({ businessPlan: db.businessPlan, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  return router;
}
