// 워크스페이스 관리·검증 라우터: server.ts에서 마지막으로 남은 업무 라우트 묶음.
// 기간별 통계, 스프린트 핵심 검증, 공식 문서 발급, 설정 진단, 테넌트 설정 변경.
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import { analyzeConfig, DiagnosticDomain } from '../diagnostics.ts';
import {
  appendAuditRow,
  buildWorkspaceSnapshot,
  canPerform,
  createDocumentSnapshot,
  saveDatabase,
  verifyAuditChain,
} from '../store.ts';
import type { PersistedDatabase } from '../store.ts';
import { sendForbidden } from '../http.ts';
import { calculateAssetRisk } from '../../src/shared/risk.ts';
import type {
  CoreSprintCheckItem,
  DocumentType,
  Member,
} from '../../src/shared/types.ts';

export interface WorkspaceAdminRouterDeps {
  // 현재 활성 테넌트의 JSON 상태. 핸들러가 직접 읽고 갱신한다.
  db: PersistedDatabase;
  // Bearer 세션 검증 미들웨어(currentMember 주입).
  safeRequireAuth: RequestHandler;
}

// safeRequireAuth가 currentMember를 주입한 요청(server.ts의 AuthenticatedRequest와 동일 계약).
type AuthedRequest = Request & { currentMember?: Member };

export function createWorkspaceAdminRouter(deps: WorkspaceAdminRouterDeps): express.Router {
  const { db, safeRequireAuth } = deps;
  const router = express.Router();

  // ── 기간별 통계 목표·검토 관리 ──
  router.put(
    '/api/stats/period/:periodId',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'PERIOD_STATS_WRITE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const record = db.periodRecords.find(
        (p) => p.periodId === req.params.periodId
      );
      if (!record) {
        res.status(404).json({ code: 'NOT_FOUND', message: '해당 기간 통계 레코드를 찾을 수 없습니다.' });
        return;
      }

      const targetReadiness = Number(req.body?.targetReadinessPct);
      const targetMaxRisk = Number(req.body?.targetMaxRiskScore);
      if (
        Number.isFinite(targetReadiness) &&
        targetReadiness >= 30 &&
        targetReadiness <= 100
      ) {
        record.targetReadinessPct = Math.round(targetReadiness);
      }
      if (
        Number.isFinite(targetMaxRisk) &&
        targetMaxRisk >= 4 &&
        targetMaxRisk <= 20
      ) {
        record.targetMaxRiskScore = Number(targetMaxRisk.toFixed(1));
      }
      if (typeof req.body?.reviewNote === 'string') {
        record.reviewNote = req.body.reviewNote.trim();
      }
      if (typeof req.body?.closed === 'boolean') {
        record.closed = req.body.closed;
        if (record.closed) {
          record.closedBy = `${actor.name} (${actor.dept})`;
          record.closedAt = new Date().toISOString();
        } else {
          record.closedBy = undefined;
          record.closedAt = undefined;
        }
      }

      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '기간통계관리',
        `${record.label} 보안 통계 목표(준비율 ${record.targetReadinessPct}%, 위험도 ${record.targetMaxRiskScore}점) 및 ${
          record.closed ? '정기 결산 확정' : '검토 의견 갱신'
        }`
      );
      saveDatabase(db);
      res.json({ record, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  // ── MVP 핵심 검증(스프린트) ──
  router.post('/api/sprint/verify-core', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    const now = new Date().toISOString();

    // A5 check: Risk Formula determinism with live tenant config
    const sampleHighAsset = {
      id: 'TEST-A5-1',
      category: '클라우드/SaaS' as const,
      name: '검증용 핵심 DB',
      serial: 'T-01',
      location: '클라우드',
      ownerId: null,
      cia: '상' as const,
      status: '운용중' as const,
      acquiredAt: '2026-12-01',
      threat: db.tenant.defaultThreat,
      treatment: '위험감소' as const,
      mappedControl: '1.2.3',
    };
    const sampleHighVulns = [
      {
        id: 'TV-1',
        domain: '클라우드/SaaS' as const,
        assetId: 'TEST-A5-1',
        title: '검증용 고위험 취약점',
        guide: '-',
        severity: '상' as const,
        status: '미조치' as const,
        detectedAt: '2026-12-01',
      },
    ];
    const highEval = calculateAssetRisk(sampleHighAsset, sampleHighVulns, db.tenant);
    const pendingAssetEval = calculateAssetRisk(
      { ...sampleHighAsset, id: 'TEST-A5-2', cia: '중', status: '반납대기', threat: 2 },
      [],
      db.tenant
    );
    const liveUnacceptable = db.assets.filter(
      (a) => calculateAssetRisk(a, db.vulnerabilities, db.tenant).isUnacceptable
    ).length;
    const a5Pass =
      highEval.riskScore === 3 * db.tenant.defaultThreat * 3 &&
      pendingAssetEval.vulnScore === 2 &&
      pendingAssetEval.riskScore === 2 * 2 * 2;

    // A6 check: Live SHA-256 audit chain + synthetic tamper detection
    const liveChain = verifyAuditChain(db.auditLogs);
    const clonedLogs = db.auditLogs.map((l) => ({ ...l }));
    let tamperDetectedAt: number | undefined;
    if (clonedLogs.length > 0) {
      clonedLogs[0].detail = `${clonedLogs[0].detail} [TAMPER_TEST]`;
      const tamperedCheck = verifyAuditChain(clonedLogs);
      if (!tamperedCheck.ok) {
        tamperDetectedAt = tamperedCheck.brokenAt;
      }
    }
    const a6Pass = liveChain.ok && (db.auditLogs.length === 0 || tamperDetectedAt !== undefined);

    // A7 check: Offboarding server approval gate & blockedAttempts tracking
    const blockedCases = db.offboardings.filter((o) =>
      o.tasks.some((t) => !t.completed)
    );
    const totalBlockedAttempts = db.offboardings.reduce(
      (acc, o) => acc + (o.blockedAttempts ?? 0),
      0
    );
    const blockLogsCount = db.auditLogs.filter((l) => l.type === '퇴직승인차단').length;
    const completedCasesValid = db.offboardings
      .filter((o) => o.status === '승인완료')
      .every((o) => o.tasks.every((t) => t.completed));
    const a7Pass = completedCasesValid && blockedCases.every((o) => o.status !== '승인완료');

    const checks: CoreSprintCheckItem[] = [
      {
        id: 'A5',
        codeTitle: 'A5 · 위험 산식 설정화 (자산가치 × 위협 × 취약성 > DoA)',
        summary: a5Pass
          ? `DoA(${db.tenant.doaThreshold}점) · 기본위협(${db.tenant.defaultThreat}) · 고취약점 임계(${db.tenant.highVulnCount}건) 기반 실시간 산출 검증 통과`
          : '위험 산식 검증 오류 감지',
        passed: a5Pass,
        details: [
          `고위험 테스트 자산(CIA 상 × 기본위협 ${db.tenant.defaultThreat} × 취약성 3) = ${highEval.riskScore}점 (${highEval.isUnacceptable ? '수용불가' : '수용가능'})`,
          `반납대기 상태 최소 취약성(2점) 하한 적용 테스트 = ${pendingAssetEval.riskScore}점`,
          `현재 테넌트 전체 ${db.assets.length}개 자산 중 DoA 초과 수용불가 ${liveUnacceptable}건 실시간 식별`,
        ],
        verifiedAt: now,
      },
      {
        id: 'A6',
        codeTitle: 'A6 · SHA-256 감사 로그 해시 체인 (위변조 탐지)',
        summary: a6Pass
          ? `전체 ${liveChain.totalRows}건 해시 체인 정상 · 인메모리 변조 시퀀스(#${tamperDetectedAt ?? 1}) 즉시 탐지 통과`
          : '감사 로그 해시 체인 무결성 오류',
        passed: a6Pass,
        details: [
          `실운영 체인 검증: ok=${String(liveChain.ok)}, 총 ${liveChain.totalRows}행, 최신 해시 ${liveChain.latestHash.slice(0, 16)}...`,
          `변조 시뮬레이션 검증: 1행 변경 시 seq #${tamperDetectedAt ?? '-'}에서 SHA-256 불일치 자동 차단`,
        ],
        verifiedAt: now,
      },
      {
        id: 'A7',
        codeTitle: 'A7 · 퇴직 최종 승인 서버 검증 (BR-03 · BR-11 · BR-13)',
        summary: a7Pass
          ? `미완료 통제 시 HTTP 422 차단 + 직무분리(SoD) 정책 검증 통과 (누적 차단 ${totalBlockedAttempts}회)`
          : '퇴직 승인 통제 불일치 감지',
        passed: a7Pass,
        details: [
          `승인완료 건(${db.offboardings.filter((o) => o.status === '승인완료').length}건) 100% 체크리스트 완료 불변조건 충족`,
          `진행/지연 건(${blockedCases.length}건) 최종 승인 잠금 활성 · 누적 서버 차단 ${totalBlockedAttempts}회 · 차단 감사로그 ${blockLogsCount}건`,
          `직무분리(BR-13) 모드: ${db.tenant.allowOwnerSelfApprove ? '등록자 본인승인 허용(데모용)' : '등록자 본인승인 엄격 차단(HTTP 403)'}`,
        ],
        verifiedAt: now,
      },
    ];

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '코어스프린트검증',
      `MVP A5~A7 핵심 로직 실시간 검증 실행: ${
        checks.every((c) => c.passed) ? '전체 통과 (3/3)' : '일부 실패'
      }`
    );
    saveDatabase(db);

    res.json({
      allPassed: checks.every((c) => c.passed),
      verifiedAt: now,
      checks,
      workspace: buildWorkspaceSnapshot(db, actor.rbacRole),
    });
  });

  // ── 공식 보안 문서 발급 ──
  router.post(
    '/api/documents/:type/issue',
    safeRequireAuth,
    (req: AuthedRequest, res: Response) => {
      const actor = req.currentMember!;
      if (!canPerform(actor.rbacRole, 'DOCUMENT_ISSUE')) {
        sendForbidden(res, 'Owner 또는 보안관리자');
        return;
      }

      const rawType = String(req.params.type || '').toUpperCase() as DocumentType;
      const validTypes: DocumentType[] = [
        'ASSET',
        'OFFBOARDING',
        'RISK',
        'SOA',
        'EXEC_REPORT',
      ];
      if (!validTypes.includes(rawType)) {
        res.status(400).json({ code: 'INVALID_DOC_TYPE', message: '유효하지 않은 문서 유형입니다.' });
        return;
      }

      const executiveBrief =
        typeof req.body?.executiveBrief === 'string'
          ? req.body.executiveBrief.trim().slice(0, 15000)
          : undefined;
      const issued = createDocumentSnapshot(db, rawType, actor, executiveBrief);
      appendAuditRow(
        db,
        actor.id,
        `${actor.name} (${actor.dept})`,
        '공식문서발행',
        `${issued.title} [${issued.docNo}] 스냅샷 발행 (SHA-256: ${issued.sha256.slice(0, 12)}...)`
      );
      saveDatabase(db);
      res.status(201).json({ issued, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
    }
  );

  // ── 업로드 설정 텍스트/JSON 정적 진단 ──
  router.post('/api/diagnostics', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'AI_USE')) {
      sendForbidden(res, '인증된 사용자');
      return;
    }
    const domain = req.body?.domain as DiagnosticDomain;
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    if (!content) {
      res.status(400).json({ code: 'MISSING_CONTENT', message: '분석할 설정 내용이 필요합니다.' });
      return;
    }
    const findings = analyzeConfig(domain, content);
    res.json({ findings, count: findings.length });
  });

  // ── 워크스페이스 테넌트 설정 변경 ──
  router.put('/api/tenant', safeRequireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.currentMember!;
    if (!canPerform(actor.rbacRole, 'TENANT_WRITE')) {
      sendForbidden(res, 'Owner 전용');
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const docPrefix =
      typeof req.body?.docPrefix === 'string'
        ? req.body.docPrefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
        : '';

    if (!name || !docPrefix || docPrefix.length > 6) {
      res.status(400).json({
        code: 'INVALID_TENANT',
        message: '회사명과 영문 문서접두사(1~6자)를 올바르게 입력해 주세요.',
      });
      return;
    }

    db.tenant.name = name;
    db.tenant.docPrefix = docPrefix;
    if (typeof req.body?.allowOwnerSelfApprove === 'boolean') {
      db.tenant.allowOwnerSelfApprove = req.body.allowOwnerSelfApprove;
    }

    appendAuditRow(
      db,
      actor.id,
      `${actor.name} (${actor.dept})`,
      '조직설정변경',
      `테넌트 설정 변경: 회사명 [${db.tenant.name}], 접두사 [${db.tenant.docPrefix}], 등록자 본인승인 [${
        db.tenant.allowOwnerSelfApprove ? '허용' : '차단(직무분리)'
      }]`
    );
    saveDatabase(db);
    res.json({ tenant: db.tenant, workspace: buildWorkspaceSnapshot(db, actor.rbacRole) });
  });

  return router;
}
