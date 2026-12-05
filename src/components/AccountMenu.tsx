import { useState } from 'react';
import { LogOut, Settings, ShieldCheck } from 'lucide-react';

// 내 계정 메뉴 컴포넌트: 사이드바 하단에 위치해 '내설정'(비밀번호 변경)·회사 설정·로그아웃을 제공한다(U-04).
interface AccountMenuProps {
  // 로그인한 사용자의 이름: 누구로 로그인했는지 화면에서 확인시키기 위함
  name: string;
  // 사용자의 권한 표시 문구: 왜 어떤 메뉴가 안 보이는지 이해하도록 돕기 위함
  roleLabel: string;
  // 내설정(비밀번호 변경) 모달을 여는 동작
  onChangePassword: () => void;
  // 로그아웃 동작: 부모가 서버 호출과 화면 초기화를 함께 처리하도록 위임함
  onLogout: () => void;
  // 회사 설정(워크스페이스·RBAC) 모달을 여는 동작
  onOpenTenantSettings?: () => void;
}

// 사이드바 하단에 놓을 "내 계정 / 내설정" 메뉴 컴포넌트를 선언함
export function AccountMenu({
  name,
  roleLabel,
  onChangePassword,
  onLogout,
  onOpenTenantSettings,
}: AccountMenuProps) {
  // 메뉴가 열려 있는지 기억하는 상태(처음에는 닫힘)
  const [open, setOpen] = useState(false);

  // 화면 구성을 반환함
  return (
    // 메뉴 전체를 감싸고 아래 항목이 위로 펼쳐지도록 기준점을 잡음
    <div className="relative pt-2">
      {/* 현재 사용자 요약 버튼: 클릭하면 메뉴를 열고 닫음, 보조기기가 상태를 알도록 aria 속성을 지정함 */}
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-slate-800/80 transition-colors"
      >
        {/* 이름의 첫 글자를 원형 아이콘으로 보여 사용자 식별을 쉽게 함 */}
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-sm font-semibold text-white">
          {name.slice(0, 1)}
        </span>
        {/* 이름과 권한을 두 줄로 표시해 로그인 상태를 항상 확인할 수 있게 함 */}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-white">{name}</span>
          <span className="block truncate text-[11px] text-slate-400">{roleLabel}</span>
        </span>
      </button>
      {/* 열려 있을 때만 메뉴 항목을 렌더링해 불필요한 요소를 줄임 */}
      {open && (
        <div role="menu" className="absolute bottom-full left-0 right-0 mb-2 bg-slate-900 border border-slate-700 rounded-xl p-1.5 shadow-2xl z-50">
          {/* 내설정: 비밀번호 재설정 임시 비밀번호로 로그인한 사용자가 반드시 먼저 변경해야 하는 항목 */}
          <button
            type="button"
            role="menuitem"
            onClick={() => { setOpen(false); onChangePassword(); }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-300 hover:bg-slate-800 transition-colors"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
            내설정 · 비밀번호 변경
          </button>
          {/* 회사 설정: 기존 하단 카드의 워크스페이스·RBAC 설정 기능을 메뉴로 옮김 */}
          {onOpenTenantSettings && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { setOpen(false); onOpenTenantSettings(); }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-300 hover:bg-slate-800 transition-colors"
            >
              <Settings className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              회사 설정 (워크스페이스·RBAC)
            </button>
          )}
          {/* 로그아웃: 공용 PC에서 세션을 끝낼 수 있도록 눈에 띄는 색으로 표시함 */}
          <button
            type="button"
            role="menuitem"
            onClick={() => { setOpen(false); onLogout(); }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-rose-400 hover:bg-slate-800 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            로그아웃
          </button>
        </div>
      )}
    </div>
  );
}
