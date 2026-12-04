import { useMemo, useState } from 'react';
import { Download, EyeOff, Plus, Search, UserCheck } from 'lucide-react';
import type { AssetStatus, CiaGrade, WorkspaceSnapshot } from '../shared/types';
import { StatusBadge } from './StatusBadge';

interface AssetsViewProps {
  workspace: WorkspaceSnapshot;
  onOpenNewAsset: () => void;
  onAssignOwner: (assetId: string, ownerId: string | null) => Promise<void>;
  onChangeAssetStatus: (assetId: string, status: AssetStatus) => Promise<void>;
  onExportAssetsCsv: () => void;
  onNavigateShadowIt?: () => void;
}

export function AssetsView({
  workspace,
  onOpenNewAsset,
  onAssignOwner,
  onChangeAssetStatus,
  onExportAssetsCsv,
  onNavigateShadowIt,
}: AssetsViewProps) {
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [ciaFilter, setCiaFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [unassignedOnly, setUnassignedOnly] = useState(false);

  const unapprovedShadowCount = useMemo(
    () =>
      workspace.shadowIts.filter(
        (s) => s.status === '미승인(탐지)' || s.status === '검토중'
      ).length,
    [workspace.shadowIts]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workspace.assets.filter((a) => {
      const owner = a.ownerId
        ? workspace.members.find((m) => m.id === a.ownerId)
        : null;
      const ownerName = owner ? owner.name : '미지정';
      const matchQ =
        !q ||
        a.id.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.serial.toLowerCase().includes(q) ||
        a.location.toLowerCase().includes(q) ||
        ownerName.toLowerCase().includes(q);
      const matchCat = catFilter === 'ALL' || a.category === catFilter;
      const matchCia = ciaFilter === 'ALL' || a.cia === ciaFilter;
      const matchStatus = statusFilter === 'ALL' || a.status === statusFilter;
      const matchUnassigned = !unassignedOnly || !a.ownerId;
      return matchQ && matchCat && matchCia && matchStatus && matchUnassigned;
    });
  }, [
    workspace.assets,
    workspace.members,
    search,
    catFilter,
    ciaFilter,
    statusFilter,
    unassignedOnly,
  ]);

  const resetFilters = () => {
    setSearch('');
    setCatFilter('ALL');
    setCiaFilter('ALL');
    setStatusFilter('ALL');
    setUnassignedOnly(false);
  };

  const ciaTone = (cia: CiaGrade) =>
    cia === '상' ? 'danger' : cia === '중' ? 'warning' : 'success';

  const statusTone = (st: AssetStatus) =>
    st === '운용중'
      ? 'success'
      : st === '반납대기'
        ? 'warning'
        : st === '폐기'
          ? 'danger'
          : 'neutral';

  const activeMembers = workspace.members.filter((m) => m.status === '재직중');

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">정보자산 대장</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            조직의 정보자산을 식별·분류하고 책임자 지정, 섀도우 IT 편입 및 퇴직자 반납 상태를 실시간으로 통제합니다.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onNavigateShadowIt && (
            <button
              type="button"
              onClick={onNavigateShadowIt}
              className="px-3.5 py-2 rounded-lg bg-white border border-rose-200 hover:bg-rose-50 text-rose-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <EyeOff className="w-3.5 h-3.5" />
              섀도우 IT 점검
              {unapprovedShadowCount > 0 && (
                <span className="font-bold tabular-nums">({unapprovedShadowCount})</span>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={onExportAssetsCsv}
            className="px-3.5 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            CSV 내보내기
          </button>
          <button
            type="button"
            onClick={onOpenNewAsset}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            새 자산 등록
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white rounded-xl p-4 border border-slate-200 space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="자산명, 자산번호(SEC-0001), 책임자, 시리얼 검색..."
              className="w-full pl-10 pr-4 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-indigo-500"
            />
          </div>
          <button
            type="button"
            onClick={resetFilters}
            className="px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-600 whitespace-nowrap shrink-0"
          >
            필터 초기화
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-200 text-xs text-slate-700 bg-white"
          >
            <option value="ALL">전체 분류</option>
            <option value="하드웨어">하드웨어</option>
            <option value="클라우드/SaaS">클라우드/SaaS</option>
            <option value="소프트웨어">소프트웨어</option>
            <option value="네트워크/보안">네트워크/보안</option>
            <option value="문서/데이터">문서/데이터</option>
          </select>
          <select
            value={ciaFilter}
            onChange={(e) => setCiaFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-200 text-xs text-slate-700 bg-white"
          >
            <option value="ALL">전체 중요도 (CIA)</option>
            <option value="상">중요도: 상</option>
            <option value="중">중요도: 중</option>
            <option value="하">중요도: 하</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-200 text-xs text-slate-700 bg-white"
          >
            <option value="ALL">전체 운영상태</option>
            <option value="운용중">운용중</option>
            <option value="반납대기">반납대기 (퇴직연동)</option>
            <option value="가용(보관)">가용(보관)</option>
            <option value="폐기">폐기</option>
          </select>
          <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={unassignedOnly}
              onChange={(e) => setUnassignedOnly(e.target.checked)}
              className="rounded text-indigo-600 focus:ring-indigo-500"
            />
            <span>책임자 미지정만 보기</span>
          </label>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[720px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">자산번호</th>
                <th className="py-3 px-4 whitespace-nowrap">분류</th>
                <th className="py-3 px-4 whitespace-nowrap">자산명 / 도입일</th>
                <th className="py-3 px-4 whitespace-nowrap">시리얼</th>
                <th className="py-3 px-4 whitespace-nowrap">장소 / 부서</th>
                <th className="py-3 px-4 whitespace-nowrap">책임자 (사용자)</th>
                <th className="py-3 px-4 whitespace-nowrap">CIA</th>
                <th className="py-3 px-4 whitespace-nowrap">상태</th>
                <th className="py-3 px-4 whitespace-nowrap text-right">관리</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500">
                    검색 조건에 맞는 정보자산이 없습니다.
                  </td>
                </tr>
              ) : (
                filtered.map((a) => {
                  const owner = a.ownerId
                    ? workspace.members.find((m) => m.id === a.ownerId)
                    : null;

                  return (
                    <tr key={a.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-bold font-mono text-slate-900 tabular-nums whitespace-nowrap">
                        {a.id}
                      </td>
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                        {a.category}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{a.name}</div>
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          도입일 {a.acquiredAt}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        {a.serial}
                      </td>
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                        {a.location}
                      </td>
                      <td className="py-3 px-4">
                        {owner ? (
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-900">{owner.name}</span>
                            <span className="text-slate-400">· {owner.dept}</span>
                            {owner.status !== '재직중' && (
                              <StatusBadge label="퇴직연동" tone="danger" showIcon={false} />
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <StatusBadge label="미지정" tone="danger" showIcon={false} />
                            <select
                              aria-label={`${a.id} 책임자 지정`}
                              value=""
                              onChange={(e) => {
                                if (e.target.value) {
                                  void onAssignOwner(a.id, e.target.value);
                                }
                              }}
                              className="px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] text-slate-700"
                            >
                              <option value="">+ 책임자 지정</option>
                              {activeMembers.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.name} ({m.dept})
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge label={a.cia} tone={ciaTone(a.cia)} showIcon={false} />
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge label={a.status} tone={statusTone(a.status)} />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {a.status === '반납대기' ? (
                          <button
                            type="button"
                            onClick={() => void onChangeAssetStatus(a.id, '가용(보관)')}
                            className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold whitespace-nowrap"
                          >
                            반납 완료처리
                          </button>
                        ) : a.status === '가용(보관)' ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void onChangeAssetStatus(a.id, '운용중')}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <UserCheck className="w-3 h-3" />
                              운용 전환
                            </button>
                            <button
                              type="button"
                              onClick={() => void onChangeAssetStatus(a.id, '폐기')}
                              className="px-2 py-1 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700 text-[11px] font-semibold"
                            >
                              폐기
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">정상 통제중</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500 tabular-nums">
          <span>
            표시 {filtered.length}건 / 전체 {workspace.assets.length}건
          </span>
          <span>
            책임자가 지정된 자산은 해당 임직원 퇴직 등록 시 회수 체크리스트에 자동 연동됩니다.
          </span>
        </div>
      </div>
    </div>
  );
}
