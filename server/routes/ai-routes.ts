// AI 프록시 라우터: server.ts에서 분리한 AI 서비스 도메인 묶음.
// 외부 AI 호출은 서버(server/ai.ts)에서만 수행하고 브라우저에는 결과만 돌려준다.
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import {
  AiServiceError,
  runAiComplianceReview,
  runAiCopilot,
  runAiExecutiveReport,
  runAiPartnerCalibration,
  runAiTriageOps,
} from '../ai.ts';
import { buildWorkspaceSnapshot, canPerform } from '../store.ts';
import type { PersistedDatabase } from '../store.ts';
import { sendForbidden } from '../http.ts';
import type { Member } from '../../src/shared/types.ts';

export interface AiRouterDeps {
  // 현재 활성 테넌트의 JSON 상태.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createAiRouter(deps: AiRouterDeps): express.Router {
  const { db, safeRequireAuth } = deps;
  const router = express.Router();

  // Server-Side AI Native Proxy Routes (Gemini 4 Hydrogen)
  router.post(
    '/api/ai/copilot',
    safeRequireAuth,
    async (req: AuthedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'AI_USE')) {
        sendForbidden(res, '인증된 워크스페이스 사용자');
        return;
      }
      const question =
        typeof req.body?.question === 'string' ? req.body.question.trim() : '';
      if (!question) {
        res.status(400).json({ code: 'INVALID_QUESTION', message: '질문 내용을 입력해 주세요.' });
        return;
      }
      const history = Array.isArray(req.body?.history)
        ? req.body.history.filter(
            (h: unknown): h is { role: 'user' | 'assistant'; content: string } =>
              Boolean(h) &&
              typeof (h as { content?: unknown }).content === 'string' &&
              ((h as { role?: unknown }).role === 'user' ||
                (h as { role?: unknown }).role === 'assistant')
          )
        : [];

      try {
        const snapshot = buildWorkspaceSnapshot(db, actor.rbacRole);
        const result = await runAiCopilot(snapshot, question, history);
        res.json(result);
      } catch (err) {
        if (err instanceof AiServiceError) {
          res.status(err.status).json({ code: err.code, message: err.message });
          return;
        }
        res.status(502).json({
          code: 'AI_ERROR',
          message: err instanceof Error ? err.message : 'AI 코파일럿 호출에 실패했습니다.',
        });
      }
    }
  );

  router.post(
    '/api/ai/triage-ops',
    safeRequireAuth,
    async (req: AuthedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'OPS_WRITE')) {
        sendForbidden(res, 'Owner, 보안관리자 또는 자산담당자');
        return;
      }
      const rawText =
        typeof req.body?.rawText === 'string' ? req.body.rawText.trim() : '';
      if (!rawText) {
        res.status(400).json({
          code: 'INVALID_RAW_TEXT',
          message: 'AI로 분석·정리할 운영현황 텍스트 또는 파일 본문을 입력해 주세요.',
        });
        return;
      }
      const titleHint =
        typeof req.body?.titleHint === 'string' ? req.body.titleHint.trim() : undefined;

      try {
        const snapshot = buildWorkspaceSnapshot(db, actor.rbacRole);
        const result = await runAiTriageOps(snapshot, rawText, titleHint);
        res.json(result);
      } catch (err) {
        if (err instanceof AiServiceError) {
          res.status(err.status).json({ code: err.code, message: err.message });
          return;
        }
        res.status(502).json({
          code: 'AI_ERROR',
          message: err instanceof Error ? err.message : 'AI 운영현황 자동 정리에 실패했습니다.',
        });
      }
    }
  );

  router.post(
    '/api/ai/generate-report',
    safeRequireAuth,
    async (req: AuthedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'OPS_WRITE')) {
        sendForbidden(res, 'Owner, 보안관리자 또는 자산담당자');
        return;
      }
      const periodLabel =
        typeof req.body?.periodLabel === 'string' && req.body.periodLabel.trim()
          ? req.body.periodLabel.trim()
          : '2026년 현재 기준';
      const focusNotes =
        typeof req.body?.focusNotes === 'string' ? req.body.focusNotes.trim() : undefined;

      try {
        const snapshot = buildWorkspaceSnapshot(db, actor.rbacRole);
        const result = await runAiExecutiveReport(snapshot, periodLabel, focusNotes);
        res.json(result);
      } catch (err) {
        if (err instanceof AiServiceError) {
          res.status(err.status).json({ code: err.code, message: err.message });
          return;
        }
        res.status(502).json({
          code: 'AI_ERROR',
          message: err instanceof Error ? err.message : 'AI 경영진 보고서 생성에 실패했습니다.',
        });
      }
    }
  );

  router.post(
    '/api/ai/compliance-review',
    safeRequireAuth,
    async (req: AuthedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'AI_USE')) {
        sendForbidden(res, '인증된 워크스페이스 사용자');
        return;
      }
      const complianceId =
        typeof req.body?.complianceId === 'string' ? req.body.complianceId.trim() : '';
      const item = db.complianceItems.find((c) => c.id === complianceId);
      if (!item) {
        res.status(404).json({ code: 'NOT_FOUND', message: '법규 의무 항목을 찾을 수 없습니다.' });
        return;
      }
      const scenarioNote =
        typeof req.body?.scenarioNote === 'string' ? req.body.scenarioNote.trim() : undefined;

      try {
        const snapshot = buildWorkspaceSnapshot(db, actor.rbacRole);
        const result = await runAiComplianceReview(snapshot, item, scenarioNote);
        res.json(result);
      } catch (err) {
        if (err instanceof AiServiceError) {
          res.status(err.status).json({ code: err.code, message: err.message });
          return;
        }
        res.status(502).json({
          code: 'AI_ERROR',
          message: err instanceof Error ? err.message : 'AI 법규 적정성 진단에 실패했습니다.',
        });
      }
    }
  );


  // 파트너 WTP 기반 C5/C9 교정 제안
  router.post(
    '/api/ai/partner-calibration',
    safeRequireAuth,
    async (req: AuthedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'AI_USE')) {
        sendForbidden(res, '인증된 워크스페이스 사용자');
        return;
      }
      try {
        const snapshot = buildWorkspaceSnapshot(db, actor.rbacRole);
        const result = await runAiPartnerCalibration(snapshot);
        res.json(result);
      } catch (err) {
        if (err instanceof AiServiceError) {
          res.status(err.status).json({ code: err.code, message: err.message });
          return;
        }
        res.status(502).json({
          code: 'AI_ERROR',
          message:
            err instanceof Error
              ? err.message
              : 'AI 파트너 인터뷰 및 가격 교정 분석에 실패했습니다.',
        });
      }
    }
  );

  return router;
}
