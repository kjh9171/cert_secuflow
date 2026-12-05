import { useState } from 'react';
import { CheckCircle2, FileCheck, History, Printer, ShieldCheck } from 'lucide-react';
import { calculateAssetRisk, formatKoreaTime } from '../shared/risk';
import type { DocumentType, IssuedDocument, WorkspaceSnapshot } from '../shared/types';

interface PrintViewProps {
  workspace: WorkspaceSnapshot;
  activeDoc: DocumentType;
  onSelectDoc: (docType: DocumentType) => void;
  onIssueDocument: (docType: DocumentType) => Promise<IssuedDocument | null>;
}

export function PrintView({
  workspace,
  activeDoc,
  onSelectDoc,
  onIssueDocument,
}: PrintViewProps) {
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);

  const selectedSnapshot = selectedSnapshotId
    ? workspace.issuedDocuments.find((d) => d.id === selectedSnapshotId) ?? null
    : null;

  const docTypeToRender: DocumentType = selectedSnapshot
    ? selectedSnapshot.docType
    : activeDoc;

  const displayAssets = selectedSnapshot?.snapshot.assets ?? workspace.assets;
  const displaySoa = selectedSnapshot?.snapshot.soaControls ?? workspace.soaControls;
  const displayTenantName =
    selectedSnapshot?.snapshot.tenantName ?? workspace.tenant.name;
  const displayDoa =
    selectedSnapshot?.snapshot.doaThreshold ?? workspace.tenant.doaThreshold;

  const displayOffboardings = selectedSnapshot?.snapshot.offboardings
    ? selectedSnapshot.snapshot.offboardings
    : workspace.offboardings.map((off) => {
        const m = workspace.members.find((mem) => mem.id === off.memberId);
        return {
          ...off,
          memberName: m?.name ?? off.memberId,
          memberDept: m?.dept ?? '-',
          memberRole: m?.roleTitle ?? '-',
        };
      });

  const displayRisks = selectedSnapshot?.snapshot.risks
    ? selectedSnapshot.snapshot.risks
    : workspace.assets.map((asset) => {
        const r = calculateAssetRisk(asset, workspace.vulnerabilities, workspace.tenant);
        return {
          asset,
          assetValue: r.assetValue,
          threat: r.threat,
          vulnScore: r.vulnScore,
          riskScore: r.riskScore,
          isUnacceptable: r.isUnacceptable,
        };
      });

  const docNoLabel = selectedSnapshot
    ? selectedSnapshot.docNo
    : `${workspace.tenant.docPrefix}-2026-DRAFT`;

  const issuedDateLabel = selectedSnapshot
    ? formatKoreaTime(selectedSnapshot.issuedAt)
    : `${new Date().toISOString().slice(0, 10)} (실시간 미리보기)`;

  const handleIssue = async () => {
    const issued = await onIssueDocument(activeDoc);
    if (issued) {
      setSelectedSnapshotId(issued.id);
    }
  };

  return (
    <div className="space-y-5">
      {/* Control Banner */}
      <div className="no-print bg-surface rounded-xl p-5 border border-line flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-ink">
            인쇄 및 결재용 공식 보안 문서 출력
          </h1>
          <p className="text-xs text-body mt-0.5">
            결재란(작성·검토·승인)이 포함된 ISMS-P 심사 제출용 양식입니다. 스냅샷을 발행하면 발행 시점 데이터와 SHA-256 해시가 불변 보존됩니다.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap rounded-lg bg-line-soft p-1 border border-line gap-1">
            {(
              [
                { type: 'ASSET', label: '정보자산 관리대장' },
                { type: 'OFFBOARDING', label: '퇴직자 보안점검 확인서' },
                { type: 'RISK', label: '위험분석 및 처리계획서' },
                { type: 'SOA', label: 'ISMS-P 운영명세서(SoA)' },
                { type: 'EXEC_REPORT', label: '통합 운영·법규 보고서' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.type}
                type="button"
                onClick={() => {
                  setSelectedSnapshotId(null);
                  onSelectDoc(tab.type);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  !selectedSnapshot && activeDoc === tab.type
                    ? 'bg-surface text-brand shadow-xs'
                    : 'text-body hover:text-ink'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void handleIssue()}
            className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <FileCheck className="w-4 h-4" />
            스냅샷 공식 발행
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="px-4 py-2 rounded-lg bg-brand hover:bg-brand-strong text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4" />
            인쇄 / PDF 저장
          </button>
        </div>
      </div>

      {/* Issued Snapshots Strip */}
      {workspace.issuedDocuments.length > 0 && (
        <div className="no-print bg-surface rounded-xl p-4 border border-line space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
              <History className="w-3.5 h-3.5 text-brand" />
              <span>발행된 불변 문서 스냅샷 ({workspace.issuedDocuments.length}건)</span>
            </div>
            {selectedSnapshot && (
              <button
                type="button"
                onClick={() => setSelectedSnapshotId(null)}
                className="text-xs font-semibold text-brand hover:underline"
              >
                실시간 데이터 미리보기로 돌아가기
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {workspace.issuedDocuments.map((doc) => (
              <button
                key={doc.id}
                type="button"
                onClick={() => setSelectedSnapshotId(doc.id)}
                className={`px-3 py-1.5 rounded-lg border text-xs text-left transition-colors tabular-nums ${
                  selectedSnapshotId === doc.id
                    ? 'bg-brand-soft border-brand-ring text-brand-strong font-semibold'
                    : 'bg-canvas border-line text-body-strong hover:bg-line-soft'
                }`}
              >
                <span className="font-mono font-bold">{doc.docNo}</span> · {doc.title} ·{' '}
                <span className="text-body">{formatKoreaTime(doc.issuedAt)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Printable A4 Paper Sheet */}
      <div
        id="printable-document"
        className="bg-surface rounded-xl p-6 sm:p-10 border border-line max-w-5xl mx-auto"
      >
        {selectedSnapshot && (
          <div className="mb-4 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2 tabular-nums">
            <span className="flex items-center gap-1.5 font-semibold">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              공식 발행 스냅샷 (불변 보관본) · 발행자: {selectedSnapshot.issuedBy}
            </span>
            <span className="font-mono text-[11px]">
              SHA-256: {selectedSnapshot.sha256.slice(0, 16)}…
              {selectedSnapshot.sha256.slice(-8)}
            </span>
          </div>
        )}

        {/* Header + Approval Box */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-6 border-b-2 border-navy">
          <div>
            <h2 className="text-2xl font-bold text-ink tracking-tight">
              {docTypeToRender === 'ASSET'
                ? '2026년도 정보자산 관리대장'
                : docTypeToRender === 'OFFBOARDING'
                  ? '퇴직자 보안점검 및 정보자산 회수 확인서'
                  : docTypeToRender === 'RISK'
                    ? '2026년도 정보보호 위험분석 및 처리계획서'
                    : docTypeToRender === 'SOA'
                      ? 'ISMS-P 정보보호 관리체계 운영명세서 (SoA)'
                      : '통합 보안운영 현황 · 법규 컴플라이언스 보고서'}
            </h2>
            <p className="text-xs text-body mt-1.5 tabular-nums">
              문서번호: {docNoLabel} | 기준일시: {issuedDateLabel} |{' '}
              {docTypeToRender === 'RISK'
                ? `DoA 기준: ${displayDoa}점 이하`
                : `조직: ${displayTenantName}`}
            </p>
          </div>
          <table className="border-collapse border border-line-strong text-xs text-center shrink-0">
            <tbody>
              <tr>
                <th
                  rowSpan={2}
                  className="border border-line-strong bg-line-soft px-2.5 py-2 font-bold w-8"
                >
                  결
                  <br />
                  재
                </th>
                <th className="border border-line-strong bg-line-soft px-5 py-1 font-semibold">
                  작성
                </th>
                <th className="border border-line-strong bg-line-soft px-5 py-1 font-semibold">
                  검토
                </th>
                <th className="border border-line-strong bg-line-soft px-5 py-1 font-semibold">
                  CISO 승인
                </th>
              </tr>
              <tr className="h-12">
                <td className="border border-line-strong text-[11px] text-body-strong font-medium px-2">
                  {selectedSnapshot ? selectedSnapshot.issuedBy.split(' ')[0] : '김종환'}
                </td>
                <td className="border border-line-strong" />
                <td className="border border-line-strong" />
              </tr>
            </tbody>
          </table>
        </div>

        {/* Body Content by Document Type */}
        {docTypeToRender === 'ASSET' && (
          <div className="mt-6 overflow-x-auto">
            <table className="w-full border-collapse border border-line-strong text-xs tabular-nums">
              <thead>
                <tr className="bg-line-soft text-ink font-bold">
                  <th className="border border-line-strong py-2 px-2 text-center">No</th>
                  <th className="border border-line-strong py-2 px-2 text-center">자산번호</th>
                  <th className="border border-line-strong py-2 px-2 text-center">분류</th>
                  <th className="border border-line-strong py-2 px-3 text-left">자산명 / 스펙</th>
                  <th className="border border-line-strong py-2 px-2 text-center">일련번호</th>
                  <th className="border border-line-strong py-2 px-2 text-center">설치장소</th>
                  <th className="border border-line-strong py-2 px-2 text-center">책임자</th>
                  <th className="border border-line-strong py-2 px-2 text-center">CIA</th>
                  <th className="border border-line-strong py-2 px-2 text-center">상태</th>
                </tr>
              </thead>
              <tbody>
                {displayAssets.map((a, i) => {
                  const owner = a.ownerId
                    ? workspace.members.find((m) => m.id === a.ownerId)?.name ?? '지정됨'
                    : '미지정';
                  return (
                    <tr key={a.id}>
                      <td className="border border-line-strong py-2 px-2 text-center">
                        {i + 1}
                      </td>
                      <td className="border border-line-strong py-2 px-2 text-center font-mono font-semibold">
                        {a.id}
                      </td>
                      <td className="border border-line-strong py-2 px-2 text-center">
                        {a.category}
                      </td>
                      <td className="border border-line-strong py-2 px-3 font-medium">
                        {a.name}
                      </td>
                      <td className="border border-line-strong py-2 px-2 text-center font-mono">
                        {a.serial}
                      </td>
                      <td className="border border-line-strong py-2 px-2 text-center">
                        {a.location}
                      </td>
                      <td className="border border-line-strong py-2 px-2 text-center">
                        {owner}
                      </td>
                      <td className="border border-line-strong py-2 px-2 text-center font-bold">
                        {a.cia}
                      </td>
                      <td className="border border-line-strong py-2 px-2 text-center">
                        {a.status}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {docTypeToRender === 'OFFBOARDING' && (
          <div className="mt-6 space-y-5">
            {displayOffboardings.map((off) => (
              <div key={off.id} className="border border-line-strong rounded-lg p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-3 border-b border-line text-xs tabular-nums">
                  <div>
                    <strong>대상자:</strong> {off.memberName} ({off.memberDept} /{' '}
                    {off.memberRole})
                  </div>
                  <div>
                    <strong>퇴직일:</strong> {off.resignationDate} |{' '}
                    <strong>승인상태:</strong> {off.status}
                    {off.approvedBy ? ` (${off.approvedBy})` : ''}
                  </div>
                </div>
                <table className="w-full border-collapse border border-line-strong text-xs">
                  <thead>
                    <tr className="bg-canvas">
                      <th className="border border-line-strong py-1.5 px-2 text-left">
                        점검 및 회수 항목
                      </th>
                      <th className="border border-line-strong py-1.5 px-2 text-center w-24">
                        연동 자산
                      </th>
                      <th className="border border-line-strong py-1.5 px-2 text-center w-24">
                        이행 여부
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {off.tasks.map((t) => (
                      <tr key={t.id}>
                        <td className="border border-line-strong py-1.5 px-2">{t.title}</td>
                        <td className="border border-line-strong py-1.5 px-2 text-center font-mono">
                          {t.linkedAssetId || '-'}
                        </td>
                        <td className="border border-line-strong py-1.5 px-2 text-center font-bold">
                          {t.completed ? '완료 (O)' : '미완료 (X)'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}

        {docTypeToRender === 'RISK' && (
          <div className="mt-6 overflow-x-auto">
            <table className="w-full border-collapse border border-line-strong text-xs tabular-nums">
              <thead>
                <tr className="bg-line-soft text-ink font-bold">
                  <th className="border border-line-strong py-2 px-2 text-center">자산번호</th>
                  <th className="border border-line-strong py-2 px-2.5 text-left">정보자산명</th>
                  <th className="border border-line-strong py-2 px-2 text-center">자산가치</th>
                  <th className="border border-line-strong py-2 px-2 text-center">위협</th>
                  <th className="border border-line-strong py-2 px-2 text-center">취약성</th>
                  <th className="border border-line-strong py-2 px-2 text-center">위험도</th>
                  <th className="border border-line-strong py-2 px-2 text-center">판정</th>
                  <th className="border border-line-strong py-2 px-2 text-center">처리전략</th>
                  <th className="border border-line-strong py-2 px-2.5 text-left">
                    적용 통제항목
                  </th>
                </tr>
              </thead>
              <tbody>
                {displayRisks.map((r) => (
                  <tr key={r.asset.id}>
                    <td className="border border-line-strong py-2 px-2 text-center font-mono font-semibold">
                      {r.asset.id}
                    </td>
                    <td className="border border-line-strong py-2 px-2.5">{r.asset.name}</td>
                    <td className="border border-line-strong py-2 px-2 text-center">
                      {r.asset.cia}({r.assetValue})
                    </td>
                    <td className="border border-line-strong py-2 px-2 text-center">{r.threat}</td>
                    <td className="border border-line-strong py-2 px-2 text-center">
                      {r.vulnScore}
                    </td>
                    <td className="border border-line-strong py-2 px-2 text-center font-bold">
                      {r.riskScore}점
                    </td>
                    <td className="border border-line-strong py-2 px-2 text-center font-bold">
                      {r.isUnacceptable ? '수용불가' : '수용가능'}
                    </td>
                    <td className="border border-line-strong py-2 px-2 text-center">
                      {r.asset.treatment}
                    </td>
                    <td className="border border-line-strong py-2 px-2.5">
                      {r.asset.mappedControl}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {docTypeToRender === 'SOA' && (
          <div className="mt-6 overflow-x-auto">
            <table className="w-full border-collapse border border-line-strong text-xs">
              <thead>
                <tr className="bg-line-soft text-ink font-bold">
                  <th className="border border-line-strong py-2 px-2 text-center w-16">번호</th>
                  <th className="border border-line-strong py-2 px-2.5 text-left w-36">
                    통제항목
                  </th>
                  <th className="border border-line-strong py-2 px-2 text-center w-16">적용</th>
                  <th className="border border-line-strong py-2 px-2 text-center w-20">
                    이행수준
                  </th>
                  <th className="border border-line-strong py-2 px-2.5 text-left">
                    운영명세서 구현 현황
                  </th>
                  <th className="border border-line-strong py-2 px-2.5 text-left w-44">
                    관련 증적
                  </th>
                </tr>
              </thead>
              <tbody>
                {displaySoa.map((c) => (
                  <tr key={c.code}>
                    <td className="border border-line-strong py-2 px-2 text-center font-mono font-bold tabular-nums">
                      {c.code}
                    </td>
                    <td className="border border-line-strong py-2 px-2.5 font-semibold">
                      {c.title}
                    </td>
                    <td className="border border-line-strong py-2 px-2 text-center">
                      {c.applicable}
                    </td>
                    <td className="border border-line-strong py-2 px-2 text-center font-bold">
                      {c.status}
                    </td>
                    <td className="border border-line-strong py-2 px-2.5">{c.statement}</td>
                    <td className="border border-line-strong py-2 px-2.5 text-[11px]">
                      {c.evidence}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {docTypeToRender === 'EXEC_REPORT' && (
          <div className="mt-6 space-y-6">
            {selectedSnapshot?.snapshot.executiveBrief && (
              <div className="p-4 rounded-lg border border-line-strong bg-canvas">
                <div className="text-xs font-bold text-ink mb-1.5">
                  경영진 종합 보고 요약 (AI 생성 초안 기반 담당자 발행)
                </div>
                <div className="text-xs text-ink whitespace-pre-wrap leading-relaxed">
                  {selectedSnapshot.snapshot.executiveBrief}
                </div>
              </div>
            )}

            <div>
              <h3 className="text-sm font-bold text-ink mb-2">
                1. 주요 보안 운영현황 접수·관찰·보고 내역
              </h3>
              <table className="w-full border-collapse border border-line-strong text-xs">
                <thead>
                  <tr className="bg-line-soft text-ink font-bold">
                    <th className="border border-line-strong py-2 px-2 text-center w-28">
                      문서ID
                    </th>
                    <th className="border border-line-strong py-2 px-2 text-center w-24">
                      분류
                    </th>
                    <th className="border border-line-strong py-2 px-2 text-center w-16">
                      심각도
                    </th>
                    <th className="border border-line-strong py-2 px-2.5 text-left">
                      제목 및 정리 요약
                    </th>
                    <th className="border border-line-strong py-2 px-2 text-center w-20">
                      진행단계
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    selectedSnapshot?.snapshot.opsReports ?? workspace.opsReports
                  ).map((op) => (
                    <tr key={op.id}>
                      <td className="border border-line-strong py-2 px-2 text-center font-mono text-[11px]">
                        {op.id}
                      </td>
                      <td className="border border-line-strong py-2 px-2 text-center">
                        {op.category}
                      </td>
                      <td className="border border-line-strong py-2 px-2 text-center font-bold">
                        {op.severity}
                      </td>
                      <td className="border border-line-strong py-2 px-2.5">
                        <div className="font-semibold text-ink">{op.title}</div>
                        <div className="text-[11px] text-body mt-0.5">
                          {op.cleanedSummary}
                        </div>
                      </td>
                      <td className="border border-line-strong py-2 px-2 text-center font-bold">
                        {op.stage}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <h3 className="text-sm font-bold text-ink mb-2">
                2. 한국 보안·개인정보 관련 법규 준수 현황 (개인정보보호법·정보통신망법·AI 기본법)
              </h3>
              <table className="w-full border-collapse border border-line-strong text-xs">
                <thead>
                  <tr className="bg-line-soft text-ink font-bold">
                    <th className="border border-line-strong py-2 px-2 text-center w-28">
                      법령
                    </th>
                    <th className="border border-line-strong py-2 px-2.5 text-left w-48">
                      의무 항목 (조항)
                    </th>
                    <th className="border border-line-strong py-2 px-2 text-center w-20">
                      준수상태
                    </th>
                    <th className="border border-line-strong py-2 px-2.5 text-left">
                      이행 증적 및 비고
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    selectedSnapshot?.snapshot.complianceItems ??
                    workspace.complianceItems
                  ).map((c) => (
                    <tr key={c.id}>
                      <td className="border border-line-strong py-2 px-2 text-center font-semibold">
                        {c.law}
                      </td>
                      <td className="border border-line-strong py-2 px-2.5">
                        <div className="font-semibold text-ink">{c.title}</div>
                        <div className="text-[11px] text-body">{c.article}</div>
                      </td>
                      <td className="border border-line-strong py-2 px-2 text-center font-bold">
                        {c.status}
                      </td>
                      <td className="border border-line-strong py-2 px-2.5 text-[11px]">
                        {c.evidenceNote || '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Document Footer */}
        <div className="mt-8 pt-4 border-t border-line flex flex-wrap items-center justify-between gap-2 text-[11px] text-body">
          <span className="flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-muted" />
            본 문서는 당사 정보보호지침(ISMS-P)에 따라 대외비(Class II)로 관리됩니다.
          </span>
          <span className="font-semibold">
            {displayTenantName} 통합보안거버넌스 (SecuFlow)
          </span>
        </div>
      </div>
    </div>
  );
}
