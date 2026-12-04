import { useMemo, useState } from 'react';
import {
  ArrowRightCircle,
  Ban,
  EyeOff,
  Plus,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type {
  CiaGrade,
  ShadowItCategory,
  ShadowItSource,
  ShadowItStatus,
  WorkspaceSnapshot,
} from '../shared/types';
import { StatusBadge } from './StatusBadge';

interface ShadowItViewProps {
  workspace: WorkspaceSnapshot;
  onCreateShadowIt: (payload: {
    appName: string;
    category: ShadowItCategory;
    discoveredVia: ShadowItSource;
    userId: string;
    riskLevel: CiaGrade;
    dataExposure: string;
  }) => Promise<void>;
  onActionShadowIt: (id: string, action: 'PROMOTE' | 'BLOCK' | 'REVIEW') => Promise<void>;
  onNavigateAssets: () => void;
}

export function ShadowItView({
  workspace,
  onCreateShadowIt,
  onActionShadowIt,
  onNavigateAssets,
}: ShadowItViewProps) {
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [showAdd, setShowAdd] = useState(false);

  const activeUsers = workspace.members.filter((m) => m.status !== '퇴직완료');
  const [appName, setAppName] = useState('');
  const [category, setCategory] = useState<ShadowItCategory>('생성형 AI');
  const [discoveredVia, setDiscoveredVia] = useState<ShadowItSource>('법인카드 내역');
  const [userId, setUserId] = useState(activeUsers[0]?.id ?? 'MEM-02');
  const [riskLevel, setRiskLevel] = useState<CiaGrade>('상');
  const [dataExposure, setDataExposure] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const stats = useMemo(() => {
    const detected = workspace.shadowIts.filter(
      (s) => s.status === '미승인(탐지)' || s.status === '검토중'
    ).length;
    const highRisk = workspace.shadowIts.filter(
      (s) =>
        s.riskLevel === '상' &&
        (s.status === '미승인(탐지)' || s.status === '검토중')
    ).length;
    const promoted = workspace.shadowIts.filter((s) => s.status === '공식편입').length;
    const blocked = workspace.shadowIts.filter((s) => s.status === '차단완료').length;
    return { detected, highRisk, promoted, blocked };
  }, [workspace.shadowIts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workspace.shadowIts.filter((s) => {
      const user = workspace.members.find((m) => m.id === s.userId);
      const matchQ =
        !q ||
        s.id.toLowerCase().includes(q) ||
        s.appName.toLowerCase().includes(q) ||
        s.dept.toLowerCase().includes(q) ||
        (user?.name.toLowerCase().includes(q) ?? false);
      const matchCat = catFilter === 'ALL' || s.category === catFilter;
      const matchStatus = statusFilter === 'ALL' || s.status === statusFilter;
      return matchQ && matchCat && matchStatus;
    });
  }, [workspace.shadowIts, workspace.members, search, catFilter, statusFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await onCreateShadowIt({
        appName,
        category,
        discoveredVia,
        userId,
        riskLevel,
        dataExposure,
      });
      setAppName('');
      setDataExposure('');
      setShowAdd(false);
    } finally {
      setSubmitting(false);
    }
  };

  const statusTone = (st: ShadowItStatus) =>
    st === '미승인(탐지)'
      ? 'danger'
      : st === '검토중'
        ? 'warning'
        : st === '공식편입'
          ? 'info'
          : 'success';

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            섀도우 IT 탐지 및 SaaS 통제
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            법인카드·SSO·EDR 로그에서 발견된 비인가 AI·SaaS 도구를 공식 정보자산으로 편입하거나 차단하며, 퇴직자 발생 시 해지 목록에 자동 연동합니다.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((p) => !p)}
          className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          비인가 서비스 탐지 등록
        </button>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
        <div className="bg-white rounded-xl p-4 border border-rose-200">
          <div className="text-xs font-medium text-rose-700">미승인 · 검토중 섀도우 IT</div>
          <div className="text-xl font-bold text-rose-600 mt-1">{stats.detected}건</div>
        </div>
        <div className="bg-white rounded-xl p-4 border border-amber-200">
          <div className="text-xs font-medium text-amber-800">고위험(상) 데이터 유출 우려</div>
          <div className="text-xl font-bold text-amber-700 mt-1">{stats.highRisk}건</div>
        </div>
        <div className="bg-white rounded-xl p-4 border border-indigo-200">
          <div className="text-xs font-medium text-indigo-700">공식 정보자산 편입 완료</div>
          <div className="text-xl font-bold text-indigo-600 mt-1">{stats.promoted}건</div>
        </div>
        <div className="bg-white rounded-xl p-4 border border-emerald-200">
          <div className="text-xs font-medium text-emerald-700">접근 차단 · 계정 회수</div>
          <div className="text-xl font-bold text-emerald-700 mt-1">{stats.blocked}건</div>
        </div>
      </div>

      {/* Inline Registration Panel */}
      {showAdd && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="bg-white rounded-xl p-5 border border-indigo-200 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <EyeOff className="w-4 h-4 text-indigo-600" />
              신규 섀도우 IT (비인가 SaaS/AI) 탐지 등록
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                서비스명 *
              </label>
              <input
                type="text"
                required
                value={appName}
                onChange={(e) => setAppName(e.target.value)}
                placeholder="예: Claude Team 개인 결제 / Figma 외부 팀"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                분류 *
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ShadowItCategory)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="생성형 AI">생성형 AI</option>
                <option value="협업 SaaS">협업 SaaS</option>
                <option value="클라우드/스토리지">클라우드/스토리지</option>
                <option value="원격/개발도구">원격/개발도구</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                탐지 경로 *
              </label>
              <select
                value={discoveredVia}
                onChange={(e) => setDiscoveredVia(e.target.value as ShadowItSource)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="법인카드 내역">법인카드 내역</option>
                <option value="SSO 감사">SSO 감사</option>
                <option value="방화벽 로그">방화벽 로그</option>
                <option value="EDR 탐지">EDR 탐지</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                사용자 (임직원) *
              </label>
              <select
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
              >
                {activeUsers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.dept})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                위험도 *
              </label>
              <select
                value={riskLevel}
                onChange={(e) => setRiskLevel(e.target.value as CiaGrade)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="상">상 (기밀·개인정보 노출)</option>
                <option value="중">중 (업무자료 보관)</option>
                <option value="하">하 (단순 유틸리티)</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                데이터 노출 우려 내역 *
              </label>
              <input
                type="text"
                required
                value={dataExposure}
                onChange={(e) => setDataExposure(e.target.value)}
                placeholder="예: 고객 명단 CSV 업로드 이력 감지"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
              >
                {submitting ? '등록 중...' : '탐지 등록'}
              </button>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="py-2 px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
              >
                취소
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div className="bg-white rounded-xl p-4 border border-slate-200 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="서비스명, 사용자명, 부서, 코드(SHW-001) 검색..."
            className="w-full pl-10 pr-4 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-indigo-500"
          />
        </div>
        <select
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 text-xs text-slate-700 bg-white"
        >
          <option value="ALL">전체 분류</option>
          <option value="생성형 AI">생성형 AI</option>
          <option value="협업 SaaS">협업 SaaS</option>
          <option value="클라우드/스토리지">클라우드/스토리지</option>
          <option value="원격/개발도구">원격/개발도구</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 text-xs text-slate-700 bg-white"
        >
          <option value="ALL">전체 상태</option>
          <option value="미승인(탐지)">미승인(탐지)</option>
          <option value="검토중">검토중</option>
          <option value="공식편입">공식편입</option>
          <option value="차단완료">차단완료</option>
        </select>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[720px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                <th className="py-3 px-4">식별번호</th>
                <th className="py-3 px-4">비인가 서비스 / 노출 우려</th>
                <th className="py-3 px-4">탐지 경로</th>
                <th className="py-3 px-4">사용자 · 부서</th>
                <th className="py-3 px-4">위험도</th>
                <th className="py-3 px-4">통제 상태</th>
                <th className="py-3 px-4 text-right">통제 조치</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    조회된 섀도우 IT 항목이 없습니다.
                  </td>
                </tr>
              ) : (
                filtered.map((s) => {
                  const user = workspace.members.find((m) => m.id === s.userId);
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        {s.id}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{s.appName}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {s.category} · {s.dataExposure}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap tabular-nums">
                        <div>{s.discoveredVia}</div>
                        <div className="text-[11px] text-slate-400">{s.detectedAt}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">
                          {user?.name ?? s.userId}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {s.dept}
                          {user && user.status !== '재직중' ? ` · ${user.status}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge
                          label={s.riskLevel}
                          tone={
                            s.riskLevel === '상'
                              ? 'danger'
                              : s.riskLevel === '중'
                                ? 'warning'
                                : 'success'
                          }
                          showIcon={false}
                        />
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge label={s.status} tone={statusTone(s.status)} />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {s.status === '공식편입' && s.linkedAssetId ? (
                          <button
                            type="button"
                            onClick={onNavigateAssets}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline font-mono"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            {s.linkedAssetId} 보기
                          </button>
                        ) : s.status === '차단완료' ? (
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            해소 완료 ({s.resolvedAt ?? '-'})
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void onActionShadowIt(s.id, 'PROMOTE')}
                              className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <ArrowRightCircle className="w-3 h-3" />
                              자산 편입
                            </button>
                            <button
                              type="button"
                              onClick={() => void onActionShadowIt(s.id, 'BLOCK')}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <Ban className="w-3 h-3" />
                              차단·회수
                            </button>
                            {s.status === '미승인(탐지)' && (
                              <button
                                type="button"
                                onClick={() => void onActionShadowIt(s.id, 'REVIEW')}
                                className="px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold"
                              >
                                검토
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
