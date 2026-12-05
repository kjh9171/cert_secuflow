import { useMemo, useState } from 'react';
import { AccountMenu } from './AccountMenu';
import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  Bug,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  EyeOff,
  FileCheck2,
  Home,
  LayoutDashboard,
  Layers,
  Scale,
  Search,
  Send,
  Server,
  Settings,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { RbacRole, Member } from '../shared/types';
import type { NavTab, BadgeCounts } from './DashboardView';

export const TOP_LEVEL_MENUS: Array<{
  id: string;
  label: string;
  icon: LucideIcon;
  tabs: NavTab[];
  roles: RbacRole[];
}> = [
  {
    id: 'home',
    label: '홈',
    icon: Home,
    tabs: ['dashboard'],
    roles: ['OWNER', 'SECURITY_ADMIN', 'ASSET_OWNER', 'VIEWER', 'AUDITOR'],
  },
  {
    id: 'organization',
    label: '조직·임직원',
    icon: Building2,
    tabs: ['organization', 'members', 'offboarding'],
    roles: ['OWNER', 'SECURITY_ADMIN', 'ASSET_OWNER', 'VIEWER', 'AUDITOR'],
  },
  {
    id: 'assets',
    label: '자산·계정',
    icon: Server,
    tabs: ['assets', 'shadowit', 'lifecycle'],
    roles: ['OWNER', 'SECURITY_ADMIN', 'ASSET_OWNER'],
  },
  {
    id: 'security-checks',
    label: '보안점검',
    icon: ShieldCheck,
    tabs: ['checklists', 'vuln', 'risk', 'soa', 'selfcheck'],
    roles: ['OWNER', 'SECURITY_ADMIN'],
  },
  {
    id: 'approvals',
    label: '신청·결재',
    icon: Send,
    tabs: ['approvals'],
    roles: ['OWNER', 'SECURITY_ADMIN', 'ASSET_OWNER', 'VIEWER'],
  },
  {
    id: 'compliance',
    label: '컴플라이언스·보고',
    icon: Scale,
    tabs: ['compliance', 'ops', 'reports', 'stats', 'print', 'audit'],
    roles: ['OWNER', 'SECURITY_ADMIN', 'AUDITOR'],
  },
  {
    id: 'settings',
    label: '설정',
    icon: Settings,
    tabs: ['checklistAdmin'],
    roles: ['OWNER', 'SECURITY_ADMIN'],
  },
];

export type TopLevelMenuId = (typeof TOP_LEVEL_MENUS)[number]['id'];

/** 메뉴 내 탭별 추가 역할 제어 (메뉴 전체 권한보다 좁게) */
const TAB_ROLES: Partial<Record<NavTab, RbacRole[]>> = {
  offboarding: ['OWNER', 'SECURITY_ADMIN', 'ASSET_OWNER'],
};

function visibleTabsFor(menuTabs: NavTab[], role: RbacRole): NavTab[] {
  return menuTabs.filter((t) => {
    const allowed = TAB_ROLES[t];
    return !allowed || allowed.includes(role);
  });
}

interface SidebarProps {
  activeTab: NavTab;
  onNavigate: (tab: NavTab) => void;
  workspace: import('../shared/types').WorkspaceSnapshot | null;
  currentMember: Member | null;
  badges: BadgeCounts;
  isOperatorWorkspace: boolean;
  mobileSidebarOpen: boolean;
  onCloseMobileSidebar: () => void;
  onOpenTenantSettings: () => void;
  // 내설정(비밀번호 변경) 모달을 여는 동작: 재설정 임시 비밀번호로 로그인한 사용자가 사용한다
  onChangePassword: () => void;
  // 로그아웃 동작(기존에 정의만 되어 있던 핸들러를 사이드바에서 연결)
  onLogout: () => void;
}

const TAB_LABELS: Record<NavTab, string> = {
  organization: '조직도·부서',
  checklists: '보안 체크리스트',
  approvals: '신청·결재함',
  lifecycle: '자산·계정 생명주기',
  reports: '보고·감사 증적',
  dashboard: '통합 대시보드',
  ops: '운영현황 보고 센터',
  compliance: '법규·컴플라이언스',
  offboarding: '퇴직자 관리·체크리스트',
  assets: '정보자산 대장',
  shadowit: '섀도우 IT 통제',
  vuln: '취약점 진단',
  risk: '위험분석 (Risk)',
  soa: '갭분석 & 운영명세서',
  selfcheck: '자가진단 체크리스트',
  checklistAdmin: '점검항목·스크립트 관리',
  stats: '기간별 통계 (반기·연도)',
  print: '인쇄·공식 결재 양식',
  audit: '감사 로그 (무결성 체인)',
  members: '임직원 목록·이력',
  partners: '설계 파트너·C5/C9 재무',
};

const TAB_ICONS: Record<NavTab, typeof Home> = {
  organization: Building2,
  checklists: ClipboardList,
  approvals: Send,
  lifecycle: Server,
  reports: BarChart3,
  dashboard: LayoutDashboard,
  ops: Send,
  compliance: Scale,
  offboarding: UserMinus,
  assets: Server,
  shadowit: EyeOff,
  vuln: Bug,
  risk: Activity,
  soa: Layers,
  selfcheck: ClipboardList,
  checklistAdmin: Settings2,
  stats: BarChart3,
  print: FileCheck2,
  audit: FileCheck2,
  members: Users,
  partners: TrendingUp,
};

function getMenuForTab(tab: NavTab): TopLevelMenuId | null {
  for (const menu of TOP_LEVEL_MENUS) {
    if (menu.tabs.includes(tab)) return menu.id;
  }
  return null;
}

export function Sidebar({
  activeTab,
  onNavigate,
  workspace,
  currentMember,
  badges,
  isOperatorWorkspace,
  mobileSidebarOpen,
  onCloseMobileSidebar,
  onOpenTenantSettings,
  onChangePassword,
  onLogout,
}: SidebarProps) {
  const activeTopMenu = useMemo(() => getMenuForTab(activeTab), [activeTab]);
  const [expandedMenus, setExpandedMenus] = useState<Set<TopLevelMenuId>>(new Set([activeTopMenu].filter(Boolean) as TopLevelMenuId[]));

  const userRole = currentMember?.rbacRole ?? 'VIEWER';
  const visibleMenus = useMemo(() => {
    return TOP_LEVEL_MENUS.filter((menu) => menu.roles.includes(userRole));
  }, [userRole]);

  const toggleMenu = (menuId: TopLevelMenuId) => {
    setExpandedMenus((prev) => {
      const next = new Set(prev);
      if (next.has(menuId)) next.delete(menuId);
      else next.add(menuId);
      return next;
    });
  };

  const handleTabClick = (tab: NavTab) => {
    onNavigate(tab);
    const menuId = getMenuForTab(tab);
    if (menuId && !expandedMenus.has(menuId)) {
      setExpandedMenus((prev) => new Set(prev).add(menuId));
    }
  };

  const navBtnClass = (tab: NavTab, isSubMenu = false) =>
    `w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
      activeTab === tab
        ? 'bg-indigo-600 text-white'
        : isSubMenu
        ? 'text-slate-300 hover:bg-slate-800 hover:text-white'
        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
    }`;

  return (
    <>
      {mobileSidebarOpen && (
        <div
          onClick={onCloseMobileSidebar}
          className="fixed inset-0 z-30 bg-slate-900/60 lg:hidden no-print"
        />
      )}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-40 w-64 bg-[#0F172A] text-slate-300 flex flex-col justify-between transition-transform duration-200 lg:translate-x-0 lg:static shrink-0 border-r border-slate-800 ${
          mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="overflow-y-auto">
          {/* Brand Header */}
          <div className="h-16 flex items-center justify-between px-5 border-b border-slate-800">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center text-white">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <span className="text-white font-bold text-base tracking-tight whitespace-nowrap">
                SecuFlow
              </span>
            </div>
            <button
              type="button"
              onClick={onCloseMobileSidebar}
              aria-label="메뉴 닫기"
              className="lg:hidden text-slate-400 hover:text-white p-1"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Navigation */}
          <nav className="p-3 space-y-1">
            {visibleMenus.map((menu) => {
              const isExpanded = expandedMenus.has(menu.id);
              const Icon = menu.icon;
              // 탭별 추가 역할 제어 (offboarding: 관리자·자산담당자만) — UI만 숨김, API는 서버 RBAC
              const visibleTabs = visibleTabsFor(menu.tabs, userRole);
              const hasActiveChild = visibleTabs.includes(activeTab);
              const badgeCount = getMenuBadgeCount(menu.id, badges, workspace);

              return (
                <div key={menu.id} className="space-y-1">
                  <button
                    type="button"
                    onClick={() => toggleMenu(menu.id)}
                    className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      isExpanded || hasActiveChild
                        ? 'bg-indigo-600/50 text-indigo-100'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                    aria-expanded={isExpanded}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4" />
                      {menu.label}
                    </span>
                    <span className="flex items-center gap-2">
                      {badgeCount > 0 && (
                        <span className="text-[11px] font-semibold tabular-nums opacity-85 bg-indigo-900/50 px-1.5 py-0.5 rounded">
                          {badgeCount}
                        </span>
                      )}
                      <ChevronRight
                        className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                          isExpanded ? 'rotate-90' : ''
                        }`}
                      />
                    </span>
                  </button>

                  {isExpanded && (
                    <div role="group" aria-label={`${menu.label} 하위 메뉴`} className="pl-2.5 space-y-0.5 animate-slide-down">
                      {visibleTabs.map((tab) => {
                        const TabIcon = TAB_ICONS[tab];
                        return (
                          <button
                            key={tab}
                            type="button"
                            onClick={() => handleTabClick(tab)}
                            className={navBtnClass(tab, true)}
                          >
                            <span className="flex items-center gap-2.5">
                              <TabIcon className="w-4 h-4" />
                              {TAB_LABELS[tab]}
                            </span>
                            {tab === 'offboarding' && badges.offboarding > 0 && (
                              <span className="text-[11px] font-semibold tabular-nums opacity-85">
                                {badges.offboarding}
                              </span>
                            )}
                            {tab === 'assets' && badges.assets > 0 && (
                              <span className="text-[11px] font-semibold tabular-nums opacity-85">
                                {badges.assets}
                              </span>
                            )}
                            {tab === 'shadowit' && badges.shadowit > 0 && (
                              <span className="text-[11px] font-semibold tabular-nums text-rose-300">
                                {badges.shadowit}
                              </span>
                            )}
                            {tab === 'vuln' && badges.vuln > 0 && (
                              <span className="text-[11px] font-semibold tabular-nums text-rose-300">
                                {badges.vuln}
                              </span>
                            )}
                            {tab === 'risk' && badges.risk > 0 && (
                              <span className="text-[11px] font-semibold tabular-nums text-amber-300">
                                {badges.risk}
                              </span>
                            )}
                            {tab === 'ops' && badges.ops > 0 && (
                              <span className="text-[11px] font-semibold tabular-nums opacity-85">
                                {badges.ops}
                              </span>
                            )}
                            {tab === 'compliance' && badges.compliance > 0 && (
                              <span className="text-[11px] font-semibold tabular-nums text-amber-300">
                                {badges.compliance}
                              </span>
                            )}
                            {tab === 'checklistAdmin' && workspace && (
                              <span className="text-[11px] font-semibold tabular-nums opacity-85">
                                {workspace.scanRules.length}
                              </span>
                            )}
                          </button>
                        );
                      })}
                      {menu.id === 'settings' && (
                        <button
                          type="button"
                          onClick={onOpenTenantSettings}
                          className="w-full flex items-center gap-2 px-3 py-1.5 rounded-lg text-[13px] font-medium transition-colors text-slate-400 hover:text-white"
                        >
                          <span className="flex items-center gap-2.5">
                            <Settings className="w-4 h-4" />
                            회사 설정 (워크스페이스·RBAC)
                          </span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {/* 운영사 내부 전용 메뉴 */}
            {isOperatorWorkspace && (
              <>
                <div className="px-3 pt-4 pb-1 text-[11px] font-semibold text-slate-400">
                  파일럿 · C5/C9 사업화
                </div>
                <button
                  type="button"
                  onClick={() => handleTabClick('partners')}
                  className={navBtnClass('partners')}
                >
                  <span className="flex items-center gap-2.5">
                    <TrendingUp className="w-4 h-4" />
                    설계 파트너 · C5/C9 재무
                  </span>
                  <span className="text-[11px] font-semibold tabular-nums text-emerald-300">
                    {workspace?.designPartners.length ?? 0}
                  </span>
                </button>
              </>
            )}
          </nav>
        </div>

        {/* Footer: 내설정(비밀번호 변경)·회사 설정·로그아웃 메뉴 + Real Chain Integrity */}
        <div className="p-3 space-y-2.5 border-t border-slate-800">
          <AccountMenu
            name={currentMember?.name ?? ''}
            roleLabel={`${currentMember?.rbacRole ?? ''} · ${currentMember?.dept ?? ''}`}
            onChangePassword={onChangePassword}
            onLogout={onLogout}
            onOpenTenantSettings={onOpenTenantSettings}
          />

          <button
            type="button"
            onClick={() => handleTabClick('audit')}
            className={`w-full text-left p-3 rounded-lg border transition-colors ${
              workspace?.auditVerification.ok
                ? 'bg-emerald-950/50 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-950/50 border-rose-500/40 text-rose-300'
            }`}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              {workspace?.auditVerification.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
              )}
              <span>
                {workspace?.auditVerification.ok
                  ? '감사 체인 무결성 정상'
                  : '감사 체인 불일치 감지'}
              </span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
              SHA-256 · {workspace?.auditVerification.totalRows ?? 0}건 ·{' '}
              {workspace?.auditVerification.verifiedAt
                ? new Date(workspace.auditVerification.verifiedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
                : '--:--'}
            </div>
          </button>
        </div>
      </aside>
    </>
  );
}

function getMenuBadgeCount(
  menuId: TopLevelMenuId,
  badges: BadgeCounts,
  workspace: import('../shared/types').WorkspaceSnapshot | null
): number {
  switch (menuId) {
    case 'home':
      return badges.alerts.length;
    case 'organization':
      return 0;
    case 'assets':
      return badges.assets + badges.shadowit;
    case 'security-checks':
      return badges.vuln + badges.risk + badges.compliance;
    case 'approvals':
      return 0; // Will be computed from approvals
    case 'compliance':
      return badges.ops + badges.compliance;
    case 'settings':
      return 0;
    default:
      return 0;
  }
}

// Simple account menu summary for sidebar footer
function AccountMenuSummary({
  name,
  roleLabel,
  onOpenSettings,
}: { name: string; roleLabel: string; onOpenSettings: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpenSettings}
      className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg hover:bg-slate-800/80 transition-colors"
      aria-label="내 계정 및 설정"
    >
      <div className="w-8 h-8 rounded-full bg-indigo-600 flex items-center justify-center text-xs font-bold text-white border border-slate-600 shrink-0">
        {name.slice(0, 1)}
      </div>
      <div className="text-left min-w-0 flex-1">
        <div className="text-xs font-semibold text-white truncate">{name}</div>
        <div className="text-[11px] text-slate-400 truncate">{roleLabel}</div>
      </div>
      <Settings className="w-4 h-4 text-slate-400 shrink-0" />
    </button>
  );
}