import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Lock,
  Save,
  TrendingUp,
} from 'lucide-react';
import { formatKoreaTime } from '../shared/risk';
import type { PeriodStatsRecord, WorkspaceSnapshot } from '../shared/types';
import { StatusBadge } from './StatusBadge';

interface PeriodStatsViewProps {
  workspace: WorkspaceSnapshot;
  onSavePeriodTarget: (
    periodId: string,
    payload: {
      targetReadinessPct?: number;
      targetMaxRiskScore?: number;
      reviewNote?: string;
      closed?: boolean;
    }
  ) => Promise<void>;
}

type Granularity = 'HALF' | 'YEAR';

export function PeriodStatsView({
  workspace,
  onSavePeriodTarget,
}: PeriodStatsViewProps) {
  const [granularity, setGranularity] = useState<Granularity>('HALF');
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>('2026-2H');

  const selectedRecord =
    workspace.periodRecords.find((p) => p.periodId === selectedPeriodId) ??
    workspace.periodRecords[workspace.periodRecords.length - 1];

  const [targetReadiness, setTargetReadiness] = useState<number>(
    selectedRecord?.targetReadinessPct ?? 85
  );
  const [targetMaxRisk, setTargetMaxRisk] = useState<number>(
    selectedRecord?.targetMaxRiskScore ?? 9
  );
  const [reviewNote, setReviewNote] = useState<string>(
    selectedRecord?.reviewNote ?? ''
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (selectedRecord) {
      setTargetReadiness(selectedRecord.targetReadinessPct);
      setTargetMaxRisk(selectedRecord.targetMaxRiskScore);
      setReviewNote(selectedRecord.reviewNote);
    }
  }, [selectedRecord]);

  const yearlySummaries = useMemo(() => {
    const years = Array.from(new Set(workspace.periodRecords.map((p) => p.year))).sort();
    return years.map((yr) => {
      const halves = workspace.periodRecords.filter((p) => p.year === yr);
      const latest = halves[halves.length - 1];
      const totalNewAssets = halves.reduce((acc, h) => acc + h.newAssets, 0);
      const totalShadowDetected = halves.reduce(
        (acc, h) => acc + h.shadowItDetected,
        0
      );
      const totalShadowResolved = halves.reduce(
        (acc, h) => acc + h.shadowItResolved,
        0
      );
      const totalOff = halves.reduce((acc, h) => acc + h.offboardingTotal, 0);
      const avgOffOnTime = Math.round(
        halves.reduce((acc, h) => acc + h.offboardingOnTimePct, 0) / halves.length
      );
      const totalVuln = halves.reduce((acc, h) => acc + h.vulnDetected, 0);
      const avgVulnClosed = Math.round(
        halves.reduce((acc, h) => acc + h.vulnClosedPct, 0) / halves.length
      );
      const avgRisk = Number(
        (halves.reduce((acc, h) => acc + h.avgRiskScore, 0) / halves.length).toFixed(1)
      );
      return {
        id: `${yr}`,
        label: `${yr}년 연간`,
        totalAssets: latest?.totalAssets ?? 0,
        newAssets: totalNewAssets,
        shadowItDetected: totalShadowDetected,
        shadowItResolved: totalShadowResolved,
        offboardingTotal: totalOff,
        offboardingOnTimePct: avgOffOnTime,
        vulnDetected: totalVuln,
        vulnClosedPct: avgVulnClosed,
        avgRiskScore: avgRisk,
        ismspReadinessPct: latest?.ismspReadinessPct ?? 0,
        targetReadinessPct: latest?.targetReadinessPct ?? 80,
      };
    });
  }, [workspace.periodRecords]);

  const displaySeries =
    granularity === 'HALF'
      ? workspace.periodRecords.map((p) => ({
          id: p.periodId,
          label: p.label,
          totalAssets: p.totalAssets,
          newAssets: p.newAssets,
          shadowItDetected: p.shadowItDetected,
          shadowItResolved: p.shadowItResolved,
          offboardingTotal: p.offboardingTotal,
          offboardingOnTimePct: p.offboardingOnTimePct,
          vulnDetected: p.vulnDetected,
          vulnClosedPct: p.vulnClosedPct,
          avgRiskScore: p.avgRiskScore,
          ismspReadinessPct: p.ismspReadinessPct,
          targetReadinessPct: p.targetReadinessPct,
        }))
      : yearlySummaries;

  const handleSave = async (closeOverride?: boolean) => {
    if (!selectedRecord || saving) return;
    setSaving(true);
    try {
      await onSavePeriodTarget(selectedRecord.periodId, {
        targetReadinessPct: targetReadiness,
        targetMaxRiskScore: targetMaxRisk,
        reviewNote,
        closed:
          typeof closeOverride === 'boolean' ? closeOverride : selectedRecord.closed,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExportStatsCsv = () => {
    const headers = [
      '기간구분',
      '관리자산수',
      '신규자산',
      '섀도우IT탐지',
      '섀도우IT해소',
      '퇴직건수',
      '퇴직기한준수율(%)',
      '취약점탐지',
      '취약점조치율(%)',
      '평균위험도',
      'ISMS-P준비율(%)',
      '목표준비율(%)',
      '결산상태',
    ];
    const rows = workspace.periodRecords.map((p) =>
      [
        `"${p.label}"`,
        p.totalAssets,
        p.newAssets,
        p.shadowItDetected,
        p.shadowItResolved,
        p.offboardingTotal,
        p.offboardingOnTimePct,
        p.vulnDetected,
        p.vulnClosedPct,
        p.avgRiskScore,
        p.ismspReadinessPct,
        p.targetReadinessPct,
        p.closed ? '결산확정' : '진행중',
      ].join(',')
    );
    const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${workspace.tenant.docPrefix}_반기_연도별_보안통계.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            반기 · 연도별 보안 통계 및 결산 관리
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            반기(1H/2H)와 연도별 정보자산, 섀도우 IT, 퇴직 통제율, 취약점 조치율, ISMS-P 준비율 추이를 비교하고 목표 KPI와 결산을 관리합니다.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex rounded-lg bg-slate-100 p-1 border border-slate-200">
            <button
              type="button"
              onClick={() => setGranularity('HALF')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                granularity === 'HALF'
                  ? 'bg-white text-indigo-600 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              반기별 추이 (1H/2H)
            </button>
            <button
              type="button"
              onClick={() => setGranularity('YEAR')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                granularity === 'YEAR'
                  ? 'bg-white text-indigo-600 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              연도별 비교 (2025·2026)
            </button>
          </div>
          <button
            type="button"
            onClick={handleExportStatsCsv}
            className="px-3.5 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            통계 CSV
          </button>
        </div>
      </div>

      {/* Visual Trend Comparison Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Chart 1: ISMS-P Readiness & Offboarding Compliance */}
        <div className="bg-white rounded-xl p-6 border border-slate-200 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-indigo-600" />
              ISMS-P 준비율 vs 퇴직 기한내 회수율 추이
            </h2>
            <span className="text-[11px] text-slate-500">단위: %</span>
          </div>

          <div className="space-y-4 tabular-nums">
            {displaySeries.map((row) => (
              <div key={row.id} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800">{row.label}</span>
                  <span className="text-slate-500">
                    준비율 <strong className="text-indigo-600">{row.ismspReadinessPct}%</strong>{' '}
                    (목표 {row.targetReadinessPct}%) · 퇴직회수{' '}
                    <strong className="text-emerald-700">{row.offboardingOnTimePct}%</strong>
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-indigo-600 rounded-full transition-all"
                      style={{ width: `${row.ismspReadinessPct}%` }}
                    />
                  </div>
                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 rounded-full transition-all"
                      style={{ width: `${row.offboardingOnTimePct}%` }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="pt-2 border-t border-slate-100 flex items-center gap-4 text-[11px] text-slate-500">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-indigo-600" />
              ISMS-P 통합 준비율
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
              퇴직자 기한내 100% 회수율
            </span>
          </div>
        </div>

        {/* Chart 2: Shadow IT Resolution, Vuln Closure & Avg Risk Score */}
        <div className="bg-white rounded-xl p-6 border border-slate-200 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              섀도우 IT 해소 · 취약점 조치율 · 평균 위험도 추이
            </h2>
            <span className="text-[11px] text-slate-500">27점 만점 기준</span>
          </div>

          <div className="space-y-4 tabular-nums">
            {displaySeries.map((row) => {
              const shadowPct =
                row.shadowItDetected > 0
                  ? Math.round((row.shadowItResolved / row.shadowItDetected) * 100)
                  : 100;
              return (
                <div key={row.id} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">{row.label}</span>
                    <span className="text-slate-500">
                      섀도우IT 해소{' '}
                      <strong className="text-slate-800">
                        {row.shadowItResolved}/{row.shadowItDetected}건 ({shadowPct}%)
                      </strong>{' '}
                      · 취약점 조치{' '}
                      <strong className="text-amber-700">{row.vulnClosedPct}%</strong> · 평균위험{' '}
                      <strong
                        className={
                          row.avgRiskScore > workspace.tenant.doaThreshold
                            ? 'text-rose-600'
                            : 'text-emerald-700'
                        }
                      >
                        {row.avgRiskScore}점
                      </strong>
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-slate-700 rounded-full"
                        style={{ width: `${shadowPct}%` }}
                      />
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-amber-500 rounded-full"
                        style={{ width: `${row.vulnClosedPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="pt-2 border-t border-slate-100 flex items-center gap-4 text-[11px] text-slate-500">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-slate-700" />
              섀도우 IT 해소율
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" />
              취약점 조치율
            </span>
          </div>
        </div>
      </div>

      {/* Half-Yearly Table & Target/Close Management Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Period Table (8 cols) */}
        <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              반기별 보안 거버넌스 실적 요약 (행을 선택해 목표·결산 관리)
            </h3>
            <span className="text-[11px] text-slate-400">
              2026년 하반기 수치는 현재 운영 데이터와 실시간 연동됩니다
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[720px]">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                  <th className="py-3 px-4">기간</th>
                  <th className="py-3 px-3 text-right">자산(신규)</th>
                  <th className="py-3 px-3 text-right">섀도우IT 해소</th>
                  <th className="py-3 px-3 text-right">퇴직 회수율</th>
                  <th className="py-3 px-3 text-right">취약점 조치율</th>
                  <th className="py-3 px-3 text-right">평균위험</th>
                  <th className="py-3 px-3 text-right">준비율/목표</th>
                  <th className="py-3 px-4">결산</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
                {workspace.periodRecords.map((p: PeriodStatsRecord) => {
                  const selected = p.periodId === selectedRecord?.periodId;
                  return (
                    <tr
                      key={p.periodId}
                      onClick={() => setSelectedPeriodId(p.periodId)}
                      className={`cursor-pointer transition-colors ${
                        selected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                        {p.label}
                      </td>
                      <td className="py-3 px-3 text-right text-slate-700">
                        {p.totalAssets}건 ({p.newAssets})
                      </td>
                      <td className="py-3 px-3 text-right text-slate-700">
                        {p.shadowItResolved}/{p.shadowItDetected}건
                      </td>
                      <td className="py-3 px-3 text-right font-semibold text-slate-800">
                        {p.offboardingOnTimePct}% ({p.offboardingTotal}건)
                      </td>
                      <td className="py-3 px-3 text-right text-slate-700">
                        {p.vulnClosedPct}% ({p.vulnDetected}건)
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-bold ${
                          p.avgRiskScore > p.targetMaxRiskScore
                            ? 'text-rose-600'
                            : 'text-emerald-700'
                        }`}
                      >
                        {p.avgRiskScore}점
                      </td>
                      <td className="py-3 px-3 text-right font-semibold text-indigo-700">
                        {p.ismspReadinessPct}% / {p.targetReadinessPct}%
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge
                          label={p.closed ? '결산확정' : '진행중'}
                          tone={p.closed ? 'success' : 'info'}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Period Target & Close Editor (4 cols) */}
        {selectedRecord && (
          <div className="lg:col-span-4 bg-white rounded-xl p-5 border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <div className="text-[11px] font-mono text-slate-400">
                  {selectedRecord.periodId}
                </div>
                <h3 className="text-sm font-bold text-slate-900">
                  {selectedRecord.label} 목표 · 결산 관리
                </h3>
              </div>
              <StatusBadge
                label={selectedRecord.closed ? '확정됨' : '운영중'}
                tone={selectedRecord.closed ? 'success' : 'warning'}
              />
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  목표 ISMS-P 인증 준비율 (%)
                </label>
                <input
                  type="number"
                  min={30}
                  max={100}
                  value={targetReadiness}
                  onChange={(e) => setTargetReadiness(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  목표 최대 평균 위험도 (점)
                </label>
                <input
                  type="number"
                  step={0.5}
                  min={4}
                  max={20}
                  value={targetMaxRisk}
                  onChange={(e) => setTargetMaxRisk(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  반기 보안 결산 및 CISO 검토 의견
                </label>
                <textarea
                  rows={3}
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                  placeholder="반기 보안 성과, 미흡 영역 및 차기 보완 계획을 기록하세요."
                />
              </div>

              {selectedRecord.closed && selectedRecord.closedAt && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 tabular-nums">
                  결산 확정: {selectedRecord.closedBy} ·{' '}
                  {formatKoreaTime(selectedRecord.closedAt)}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="flex-1 py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  목표 · 의견 저장
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave(!selectedRecord.closed)}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center gap-1 border ${
                    selectedRecord.closed
                      ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      : 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                  }`}
                >
                  {selectedRecord.closed ? (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      결산 해제
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      결산 확정
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
