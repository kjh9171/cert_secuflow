import type { NavTab } from './DashboardView';

// 시작 체크리스트 한 단계의 정보를 정의함(문구·완료 여부·이동 동작을 한 묶음으로 관리하기 위함)
interface Step {
  // 단계를 구분하는 고유 키(React 목록 렌더링용)
  key: string;
  // 이용자에게 보여 줄 단계 제목
  title: string;
  // 왜 필요한지 한 줄 설명: 약어를 모르는 이용자도 이해하게 하려는 목적
  hint: string;
  // 이 단계가 이미 끝났는지 여부(실제 데이터 건수로 계산해 가짜 완료를 방지함)
  done: boolean;
  // 클릭 시 해당 화면으로 이동하는 동작
  go: () => void;
}

// 부모가 넘겨줄 실제 데이터 건수와 이동 함수를 정의함
interface OnboardingChecklistProps {
  // 등록된 부서 수
  departmentCount: number;
  // 등록된 임직원 수(본인 포함)
  memberCount: number;
  // 등록된 정보자산 수
  assetCount: number;
  // 실행된 점검(자가진단 응답·진단 실행) 수
  checkCount: number;
  // 회사명이 기본값("내 회사")이 아닌지 여부
  companyNamed: boolean;
  // 화면 이동 함수: 메뉴 키를 받아 해당 화면으로 보냄
  onNavigate: (tab: NavTab) => void;
  // 회사 정보(테넌트 설정) 모달을 여는 동작: 옵셔널
  onOpenTenantSettings?: () => void;
}

// 시작 체크리스트 컴포넌트를 선언함
export function OnboardingChecklist({
  departmentCount,
  memberCount,
  assetCount,
  checkCount,
  companyNamed,
  onNavigate,
  onOpenTenantSettings,
}: OnboardingChecklistProps) {
  // 5단계를 실제 데이터 건수로 판정해 구성함(저장된 완료 플래그 대신 사실 기반으로 계산)
  const steps: Step[] = [
    {
      key: 'company',
      title: '회사 정보 확인',
      hint: '회사명과 문서 접두사는 인쇄 양식에 표시됩니다.',
      done: companyNamed,
      go: () => onOpenTenantSettings?.(),
    },
    {
      key: 'dept',
      title: '부서 등록',
      hint: '자산과 임직원을 부서별로 나눠 봅니다.',
      done: departmentCount > 0,
      go: () => onNavigate('organization'),
    },
    {
      key: 'member',
      title: '임직원 등록',
      hint: '자산 책임자와 퇴직 통제의 기준이 됩니다.',
      done: memberCount > 0,
      go: () => onNavigate('organization'),
    },
    {
      key: 'asset',
      title: '정보자산 등록',
      hint: '서버·계정·SaaS 등을 등록하면 위험도가 계산됩니다.',
      done: assetCount > 0,
      go: () => onNavigate('assets'),
    },
    {
      key: 'check',
      title: '첫 점검 실행',
      hint: '자가진단을 시작하면 ISMS-P 준비 수준을 알 수 있습니다.',
      done: checkCount > 0,
      go: () => onNavigate('selfcheck'),
    },
  ];

  // 완료된 단계 수를 세어 진행률 표시에 사용함
  const doneCount = steps.filter((s) => s.done).length;
  // 전부 끝났으면 화면을 차지하지 않도록 아무것도 그리지 않음
  if (doneCount === steps.length) return null;

  // 체크리스트 카드를 그림
  return (
    // 대시보드 최상단에 두어 신규 이용자가 가장 먼저 보게 함
    <section className="rounded-2xl border border-indigo-200 bg-indigo-50 p-5" aria-label="시작하기">
      {/* 제목과 진행률: "얼마나 남았는지"를 알려 부담을 줄임 */}
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-base font-bold text-slate-900">시작하기 · {doneCount}/{steps.length} 완료</h2>
      </div>
      {/* 단계 목록: 완료된 항목은 체크 표시와 취소선으로 구분함 */}
      <ol className="space-y-2">
        {steps.map((s) => (
          <li key={s.key} className="flex items-center gap-3 rounded-lg bg-white px-4 py-3">
            {/* 완료 여부를 텍스트로도 제공해 색에만 의존하지 않게 함 */}
            <span aria-hidden="true" className={s.done ? 'text-emerald-600' : 'text-slate-300'}>
              {s.done ? '✔' : '○'}
            </span>
            {/* 단계 제목과 설명 */}
            <span className="min-w-0 flex-1">
              <span
                className={`block text-sm font-semibold ${s.done ? 'text-slate-400 line-through' : 'text-slate-800'}`}
              >
                {s.title}
              </span>
              <span className="block text-xs text-slate-500">{s.hint}</span>
            </span>
            {/* 미완료 단계에만 이동 버튼을 보여 다음 행동을 명확히 함 */}
            {!s.done && (
              <button
                type="button"
                onClick={s.go}
                className="shrink-0 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                시작
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
