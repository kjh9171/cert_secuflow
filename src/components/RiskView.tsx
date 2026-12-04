import { useMemo } from 'react';
import { Grid, Printer } from 'lucide-react';
import { calculateAssetRisk } from '../shared/risk';
import type { RiskTreatmentStrategy, WorkspaceSnapshot } from '../shared/types';
import { StatusBadge } from './StatusBadge';

interface RiskViewProps {
  workspace: WorkspaceSnapshot;
  onUpdateRiskConfig: (payload: {
    doaThreshold: number;
    defaultThreat?: 1 | 2 | 3;
    highVulnCount?: number;
  }) => Promise<void>;
  onUpdateTreatment: (
    assetId: string,
    payload: { treatment?: RiskTreatmentStrategy; mappedControl?: string; threat?: 1 | 2 | 3 }
  ) => Promise<void>;
  onPrintRiskReport: () => void;
}

export function RiskView({
  workspace,
  onUpdateRiskConfig,
  onUpdateTreatment,
  onPrintRiskReport,
}: RiskViewProps) {
  const risks = useMemo(() => {
    return workspace.assets.map((asset) => ({
      asset,
      ...calculateAssetRisk(asset, workspace.vulnerabilities, workspace.tenant),
    }));
  }, [workspace.assets, workspace.vulnerabilities, workspace.tenant]);

  const unacceptableCount = risks.filter((r) => r.isUnacceptable).length;
  const acceptableCount = risks.length - unacceptableCount;
  const avgScore =
    risks.length > 0
      ? (risks.reduce((acc, r) => acc + r.riskScore, 0) / risks.length).toFixed(1)
      : '0.0';

  const matrixRows = [
    { val: 3, label: '가치 상(3)' },
    { val: 2, label: '가치 중(2)' },
    { val: 1, label: '가치 하(1)' },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            정보보호 위험분석 및 처리계획
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            A5 위험 산식(자산가치 × 위협 × 취약성)을 기반으로 위험도(1~27점)를 산출하고 수용가능위험수준(DoA) 초과 자산을 관리합니다.
          </p>
        </div>
        <button
          type="button"
          onClick={onPrintRiskReport}
          className="px-4 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start lg:self-auto"
        >
          <Printer className="w-3.5 h-3.5 text-indigo-600" />
          위험분석 결과서 출력
        </button>
      </div>

      {/* Top Grid: 3x3 Risk Heatmap + A5 Risk Config & DoA Controller */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-5 bg-white rounded-xl p-5 border border-slate-200 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Grid className="w-4 h-4 text-indigo-600" />
                위험도 매트릭스 (자산가치 × 취약성)
              </h2>
              <span className="text-[11px] text-slate-500 tabular-nums">
                기본위협 {workspace.tenant.defaultThreat} 기준
              </span>
            </div>

            <div className="space-y-1.5 tabular-nums">
              {matrixRows.map((row) => (
                <div key={row.val} className="grid grid-cols-4 gap-1.5 items-center">
                  <div className="text-[11px] font-semibold text-slate-600 text-right pr-2">
                    {row.label}
                  </div>
                  {[1, 2, 3].map((vuln) => {
                    const count = risks.filter(
                      (r) => r.assetValue === row.val && r.vulnScore === vuln
                    ).length;
                    const baseScore = row.val * workspace.tenant.defaultThreat * vuln;
                    const cellStyle =
                      baseScore >= 12
                        ? 'bg-rose-600 text-white'
                        : baseScore >= 6
                          ? 'bg-amber-400 text-slate-900'
                          : 'bg-emerald-500 text-white';

                    return (
                      <div
                        key={vuln}
                        className={`h-14 rounded-lg ${cellStyle} flex flex-col items-center justify-center`}
                      >
                        <span className="text-sm font-bold">{count}건</span>
                        <span className="text-[10px] opacity-90">취약성 {vuln}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
              <div className="grid grid-cols-4 gap-1.5 text-center text-[11px] font-medium text-slate-500 pt-1">
                <div />
                <div>취약성 하(1)</div>
                <div>취약성 중(2)</div>
                <div>취약성 상(3)</div>
              </div>
            </div>
          </div>

          <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span>고위험 15~27점</span>
            <span>·</span>
            <span>중위험 8~14점</span>
            <span>·</span>
            <span>저위험 1~7점</span>
          </div>
        </div>

        {/* DoA & A5 Parameter Controller */}
        <div className="lg:col-span-7 bg-white rounded-xl p-5 border border-slate-200 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  A5 위험 산식 & 수용가능위험수준(DoA) 설정
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  위험점수 = 자산가치(1~3) × 위협도(1~3) × 취약성(1~3). DoA 초과 시 위험처리계획 수립이 필수입니다.
                </p>
              </div>
              <div className="text-xs font-semibold text-indigo-700 tabular-nums shrink-0">
                현재 DoA:{' '}
                <span className="text-lg font-bold text-indigo-600">
                  {workspace.tenant.doaThreshold}점
                </span>{' '}
                이하 수용
              </div>
            </div>

            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { label: '엄격 통제 (6점)', val: 6 },
                    { label: '표준 기준 (9점)', val: 9 },
                    { label: '완화 기준 (15점)', val: 15 },
                  ].map((preset) => (
                    <button
                      key={preset.val}
                      type="button"
                      onClick={() =>
                        void onUpdateRiskConfig({ doaThreshold: preset.val })
                      }
                      className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                        workspace.tenant.doaThreshold === preset.val
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] text-slate-400 tabular-nums">범위 4~18점</span>
              </div>

              <input
                type="range"
                aria-label="수용가능위험수준 DoA 슬라이더"
                min={4}
                max={18}
                value={workspace.tenant.doaThreshold}
                onChange={(e) =>
                  void onUpdateRiskConfig({ doaThreshold: Number(e.target.value) })
                }
                className="w-full h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-indigo-600"
              />

              {/* A5 Formula Tenant Parameters: defaultThreat & highVulnCount */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="a5-default-threat"
                      className="text-xs font-semibold text-slate-700"
                    >
                      조직 기본 위협도 (A5)
                    </label>
                    <select
                      id="a5-default-threat"
                      value={workspace.tenant.defaultThreat}
                      onChange={(e) =>
                        void onUpdateRiskConfig({
                          doaThreshold: workspace.tenant.doaThreshold,
                          defaultThreat: Number(e.target.value) as 1 | 2 | 3,
                        })
                      }
                      className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-xs font-semibold text-slate-800 tabular-nums"
                    >
                      <option value={1}>1점 (낮음)</option>
                      <option value={2}>2점 (보통 · 표준)</option>
                      <option value={3}>3점 (높음)</option>
                    </select>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    개별 위협도 미지정 자산 및 매트릭스 산출 기본값
                  </p>
                </div>

                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="a5-high-vuln-count"
                      className="text-xs font-semibold text-slate-700"
                    >
                      최대 취약성(3점) 건수 기준
                    </label>
                    <select
                      id="a5-high-vuln-count"
                      value={workspace.tenant.highVulnCount}
                      onChange={(e) =>
                        void onUpdateRiskConfig({
                          doaThreshold: workspace.tenant.doaThreshold,
                          highVulnCount: Number(e.target.value),
                        })
                      }
                      className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-xs font-semibold text-slate-800 tabular-nums"
                    >
                      <option value={1}>1건 이상</option>
                      <option value={2}>2건 이상 (표준)</option>
                      <option value={3}>3건 이상</option>
                      <option value={4}>4건 이상</option>
                    </select>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    미조치 취약점이 설정 건수 이상(또는 상 1건)이면 취약성 3점 부여
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-1 tabular-nums">
            <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200">
              <div className="text-xs font-semibold text-rose-800">수용불가 (초과)</div>
              <div className="text-xl font-bold text-rose-700 mt-0.5">
                {unacceptableCount}건
              </div>
              <div className="text-[11px] text-rose-700 mt-0.5">위험처리계획 필수</div>
            </div>
            <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200">
              <div className="text-xs font-semibold text-emerald-800">수용가능 (이하)</div>
              <div className="text-xl font-bold text-emerald-700 mt-0.5">
                {acceptableCount}건
              </div>
              <div className="text-[11px] text-emerald-700 mt-0.5">현행 통제 유지</div>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-xs font-semibold text-slate-600">평균 잔여 위험도</div>
              <div className="text-xl font-bold text-slate-900 mt-0.5">{avgScore}점</div>
              <div className="text-[11px] text-slate-500 mt-0.5">27점 만점 기준</div>
            </div>
          </div>
        </div>
      </div>

      {/* Risk Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            자산별 위험평가 산출 및 위험처리계획 (SoA 통제항목 매핑)
          </h3>
          <span className="text-[11px] text-slate-500">
            취약점 조치 완료 시 취약성 점수가 자동으로 내려갑니다 (반납대기 자산은 최소 취약성 2점 적용).
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[720px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                <th className="py-3 px-4">자산번호 / 자산명</th>
                <th className="py-3 px-3 text-center">자산가치(CIA)</th>
                <th className="py-3 px-3 text-center">위협도</th>
                <th className="py-3 px-3 text-center">취약성</th>
                <th className="py-3 px-3 text-center">위험도</th>
                <th className="py-3 px-3">판정</th>
                <th className="py-3 px-3">위험처리 전략</th>
                <th className="py-3 px-4">매핑 ISMS-P 통제항목</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {risks.map((r) => {
                const a = r.asset;
                const scoreTone =
                  r.riskScore >= 15
                    ? 'danger'
                    : r.isUnacceptable
                      ? 'warning'
                      : 'success';

                return (
                  <tr key={a.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-bold font-mono text-slate-900 tabular-nums">
                        {a.id}
                      </div>
                      <div className="text-[11px] text-slate-600">{a.name}</div>
                    </td>
                    <td className="py-3 px-3 text-center font-semibold text-slate-800 tabular-nums">
                      {a.cia} ({r.assetValue})
                    </td>
                    <td className="py-3 px-3 text-center tabular-nums">
                      <select
                        aria-label={`${a.id} 위협도`}
                        value={r.threat}
                        onChange={(e) =>
                          void onUpdateTreatment(a.id, {
                            threat: Number(e.target.value) as 1 | 2 | 3,
                          })
                        }
                        className="px-2 py-1 rounded-md border border-slate-200 bg-white text-xs text-slate-800"
                      >
                        <option value={1}>1 (하)</option>
                        <option value={2}>2 (중)</option>
                        <option value={3}>3 (상)</option>
                      </select>
                    </td>
                    <td className="py-3 px-3 text-center tabular-nums">
                      <div
                        className={`font-bold ${
                          r.vulnScore === 3 ? 'text-rose-600' : 'text-slate-700'
                        }`}
                      >
                        {r.vulnScore}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        미조치 {r.openVulnCount}건
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center tabular-nums">
                      <StatusBadge
                        label={`${r.riskScore}점`}
                        tone={scoreTone}
                        showIcon={false}
                      />
                    </td>
                    <td className="py-3 px-3">
                      <StatusBadge
                        label={r.isUnacceptable ? '수용불가' : '수용가능'}
                        tone={r.isUnacceptable ? 'danger' : 'success'}
                      />
                    </td>
                    <td className="py-3 px-3">
                      <select
                        aria-label={`${a.id} 위험처리 전략`}
                        value={a.treatment}
                        onChange={(e) =>
                          void onUpdateTreatment(a.id, {
                            treatment: e.target.value as RiskTreatmentStrategy,
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800"
                      >
                        <option value="위험감소">위험감소 (보호대책)</option>
                        <option value="위험수용">위험수용 (잔여위험)</option>
                        <option value="위험전가">위험전가 (보험·위탁)</option>
                        <option value="위험회피">위험회피 (서비스중단)</option>
                      </select>
                    </td>
                    <td className="py-3 px-4">
                      <select
                        aria-label={`${a.id} ISMS-P 통제항목`}
                        value={a.mappedControl}
                        onChange={(e) =>
                          void onUpdateTreatment(a.id, { mappedControl: e.target.value })
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 max-w-[210px]"
                      >
                        {workspace.soaControls.map((c) => {
                          const label = `${c.code} ${c.title}`;
                          return (
                            <option key={c.code} value={label}>
                              {label}
                            </option>
                          );
                        })}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
