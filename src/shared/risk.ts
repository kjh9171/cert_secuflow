import type {
  Asset,
  PeriodPreset,
  SelfCheckQuestion,
  TenantConfig,
  Vulnerability,
} from './types.ts';

export interface AssetRiskResult {
  assetValue: number;
  threat: number;
  vulnScore: number;
  riskScore: number;
  openVulnCount: number;
  isUnacceptable: boolean;
}

export function calculateAssetRisk(
  asset: Pick<Asset, 'id' | 'cia' | 'threat' | 'status'>,
  vulnerabilities: ReadonlyArray<Pick<Vulnerability, 'assetId' | 'severity' | 'status'>>,
  config: Pick<TenantConfig, 'doaThreshold' | 'defaultThreat' | 'highVulnCount'>
): AssetRiskResult {
  const assetValue = asset.cia === '상' ? 3 : asset.cia === '중' ? 2 : 1;
  const threat = asset.threat || config.defaultThreat;
  const openVulns = vulnerabilities.filter(
    (v) => v.assetId === asset.id && v.status !== '조치완료' && v.status !== '예외승인'
  );

  let vulnScore = 1;
  if (openVulns.some((v) => v.severity === '상') || openVulns.length >= config.highVulnCount) {
    vulnScore = 3;
  } else if (openVulns.length === 1 || asset.status === '반납대기') {
    vulnScore = 2;
  }

  const riskScore = assetValue * threat * vulnScore;
  return {
    assetValue,
    threat,
    vulnScore,
    riskScore,
    openVulnCount: openVulns.length,
    isUnacceptable: riskScore > config.doaThreshold,
  };
}

export function calculateSelfCheckStats(questions: ReadonlyArray<SelfCheckQuestion>) {
  let rawPoints = 0;
  const maxPoints = questions.length * 2;
  for (const q of questions) {
    if (q.answer === 'YES') rawPoints += 2;
    else if (q.answer === 'PARTIAL') rawPoints += 1;
  }
  const pct = maxPoints > 0 ? Math.round((rawPoints / maxPoints) * 100) : 0;
  return {
    earned: rawPoints / 2,
    maxCount: questions.length,
    pct,
  };
}

export function formatKoreaTime(isoString: string): string {
  try {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return isoString;
    const parts = new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
  } catch {
    return isoString;
  }
}

export function computeDdayInfo(resignationDate: string, status: string): { label: string; isOverdue: boolean } {
  if (status === '승인완료') {
    return { label: '완료', isOverdue: false };
  }
  const todayStr = new Date().toISOString().slice(0, 10);
  const today = new Date(`${todayStr}T00:00:00Z`).getTime();
  const target = new Date(`${resignationDate}T00:00:00Z`).getTime();
  if (Number.isNaN(target)) return { label: '-', isOverdue: false };
  const diffDays = Math.round((target - today) / 86400000);
  if (diffDays === 0) return { label: 'D-Day', isOverdue: false };
  if (diffDays > 0) return { label: `D-${diffDays}`, isOverdue: false };
  return { label: `D+${Math.abs(diffDays)} 지연`, isOverdue: true };
}

export function isDateInPeriod(dateStr: string | undefined, period: PeriodPreset): boolean {
  if (!dateStr || period === 'ALL') return true;
  const d = dateStr.slice(0, 10);
  if (period === '2026-2H') return d >= '2026-07-01' && d <= '2026-12-31';
  if (period === '2026-1H') return d >= '2026-01-01' && d <= '2026-06-30';
  if (period === '2026-YEAR') return d >= '2026-01-01' && d <= '2026-12-31';
  if (period === '2025-2H') return d >= '2025-07-01' && d <= '2025-12-31';
  if (period === '2025-1H') return d >= '2025-01-01' && d <= '2025-06-30';
  if (period === '2025-YEAR') return d >= '2025-01-01' && d <= '2025-12-31';
  if (period === 'RECENT_30') {
    const now = new Date();
    const past = new Date(now.getTime() - 30 * 86400000).toISOString().slice(0, 10);
    return d >= past;
  }
  return true;
}

export const PERIOD_LABELS: Record<PeriodPreset, string> = {
  ALL: '전체 기간',
  RECENT_30: '최근 30일',
  '2026-2H': '2026년 하반기',
  '2026-1H': '2026년 상반기',
  '2026-YEAR': '2026년 연간',
  '2025-2H': '2025년 하반기',
  '2025-1H': '2025년 상반기',
  '2025-YEAR': '2025년 연간',
};
