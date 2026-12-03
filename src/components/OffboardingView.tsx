import { CheckSquare, Link2, Settings2, UserPlus } from 'lucide-react';
import { computeDdayInfo } from '../shared/risk';
import type { WorkspaceSnapshot } from '../shared/types';
import { StatusBadge } from './StatusBadge';

interface OffboardingViewProps {
  workspace: WorkspaceSnapshot;
  isAdmin?: boolean;
  onManageTemplates?: () => void;
  onOpenNewOffboarding: () => void;
  onOpenDrawer: (offId: string) => void;
}

export function OffboardingView({
  workspace,
  isAdmin = false,
  onManageTemplates,
  onOpenNewOffboarding,
  onOpenDrawer,
}: OffboardingViewProps) {
  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            퇴직자 관리 및 자산·계정 회수 통제
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            퇴직자 등록 시 정보자산 대장의 보유 자산이 자동 매핑되며, 100% 회수 전까지 서버에서 최종 승인을 차단합니다.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-auto">
          {isAdmin && onManageTemplates && (
            <button
              type="button"
              onClick={onManageTemplates}
              className="px-3.5 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 tabular-nums"
            >
              <Settings2 className="w-3.5 h-3.5 text-indigo-600" />
              <span>기본 체크리스트 관리 ({workspace.offboardingTemplates.filter((t) => t.enabled).length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenNewOffboarding}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-4 h-4" />
            퇴직자 등록 (자산 자동연동)
          </button>
        </div>
      </div>

      {workspace.offboardings.length === 0 ? (
        <div className="bg-white rounded-xl p-12 border border-slate-200 text-center space-y-3">
          <p className="text-sm font-medium text-slate-600">등록된 퇴직 프로세스가 없습니다.</p>
          <button
            type="button"
            onClick={onOpenNewOffboarding}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
          >
            첫 퇴직자 등록하기
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {workspace.offboardings.map((off) => {
            const emp = workspace.members.find((m) => m.id === off.memberId);
            const done = off.tasks.filter((t) => t.completed).length;
            const total = off.tasks.length;
            const pct = total > 0 ? Math.round((done / total) * 100) : 100;
            const linkedAssets = off.tasks
              .filter((t) => t.linkedAssetId)
              .map((t) => workspace.assets.find((a) => a.id === t.linkedAssetId))
              .filter((a): a is NonNullable<typeof a> => Boolean(a));
            const dday = computeDdayInfo(off.resignationDate, off.status);

            const borderClass =
              off.status === '지연' || dday.isOverdue
                ? 'border-rose-300'
                : off.status === '승인완료'
                  ? 'border-emerald-200'
                  : 'border-slate-200';

            const statusTone =
              off.status === '승인완료'
                ? 'success'
                : off.status === '지연' || dday.isOverdue
                  ? 'danger'
                  : off.status === '승인대기'
                    ? 'warning'
                    : 'info';

            return (
              <div
                key={off.id}
                className={`bg-white rounded-xl p-5 border ${borderClass} flex flex-col justify-between space-y-4`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {off.id} · {emp?.dept ?? '-'}
                      </div>
                      <h3 className="text-base font-bold text-slate-900 mt-0.5">
                        {emp?.name ?? off.memberId}
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        퇴직예정일 <strong className="text-slate-800">{off.resignationDate}</strong> ·{' '}
                        <span className={dday.isOverdue ? 'text-rose-600 font-semibold' : ''}>
                          {dday.label}
                        </span>
                      </p>
                    </div>
                    <StatusBadge label={off.status} tone={statusTone} />
                  </div>

                  {/* Linked Assets Summary */}
                  <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-700 flex items-center gap-1.5 tabular-nums">
                      <Link2 className="w-3.5 h-3.5 text-indigo-600" />
                      <span>정보자산 대장 연동 항목 ({linkedAssets.length}건)</span>
                    </div>
                    {linkedAssets.length > 0 ? (
                      linkedAssets.map((a) => (
                        <div
                          key={a.id}
                          className="flex items-center justify-between text-[11px] py-0.5"
                        >
                          <span className="text-slate-700 truncate pr-2">
                            <span className="font-mono text-slate-500">{a.id}</span> {a.name}
                          </span>
                          <span
                            className={`font-semibold shrink-0 ${
                              a.status === '반납대기' ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {a.status}
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="text-[11px] text-slate-400">
                        직접 할당된 물리·클라우드 자산 없음
                      </div>
                    )}
                  </div>

                  {/* Progress */}
                  <div className="mt-4 tabular-nums">
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-semibold text-slate-700">회수·보안점검 진행률</span>
                      <span
                        className={`font-bold ${
                          pct === 100 ? 'text-emerald-700' : 'text-indigo-600'
                        }`}
                      >
                        {pct}% ({done}/{total})
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          pct === 100 ? 'bg-emerald-600' : 'bg-indigo-600'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenDrawer(off.id)}
                  className="w-full py-2.5 rounded-lg bg-slate-900 hover:bg-indigo-600 text-white text-xs font-semibold transition-colors flex items-center justify-center gap-1.5"
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  체크리스트 점검 및 승인 관리
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
