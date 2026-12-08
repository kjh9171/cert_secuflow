// 코드 분할(P2 번들 분할 과제): 인증 이후에만 쓰이는 화면을 지연 로드한다.
// 로그인 화면 첫 로드에서는 이 모듈의 동적 import가 실행되지 않아 초기 번들이 작아진다.
import { lazy } from 'react';

// 탭 화면
export const ApprovalsView = lazy(() =>
  import('./ApprovalsView').then((m) => ({ default: m.ApprovalsView }))
);
export const AssetsView = lazy(() =>
  import('./AssetsView').then((m) => ({ default: m.AssetsView }))
);
export const AuditLogView = lazy(() =>
  import('./AuditAndMembersView').then((m) => ({ default: m.AuditLogView }))
);
export const MembersView = lazy(() =>
  import('./AuditAndMembersView').then((m) => ({ default: m.MembersView }))
);
export const ChecklistAdminView = lazy(() =>
  import('./ChecklistAdminView').then((m) => ({ default: m.ChecklistAdminView }))
);
export const ChecklistsView = lazy(() =>
  import('./ChecklistsView').then((m) => ({ default: m.ChecklistsView }))
);
export const ComplianceView = lazy(() =>
  import('./ComplianceView').then((m) => ({ default: m.ComplianceView }))
);
export const DashboardView = lazy(() =>
  import('./DashboardView').then((m) => ({ default: m.DashboardView }))
);
export const LifecycleView = lazy(() =>
  import('./LifecycleView').then((m) => ({ default: m.LifecycleView }))
);
export const OffboardingView = lazy(() =>
  import('./OffboardingView').then((m) => ({ default: m.OffboardingView }))
);
export const OpsCenterView = lazy(() =>
  import('./OpsCenterView').then((m) => ({ default: m.OpsCenterView }))
);
export const OrganizationView = lazy(() =>
  import('./OrganizationView').then((m) => ({ default: m.OrganizationView }))
);
export const PartnerGtmView = lazy(() =>
  import('./PartnerGtmView').then((m) => ({ default: m.PartnerGtmView }))
);
export const PeriodStatsView = lazy(() =>
  import('./PeriodStatsView').then((m) => ({ default: m.PeriodStatsView }))
);
export const PrintView = lazy(() =>
  import('./PrintView').then((m) => ({ default: m.PrintView }))
);
export const ReportsView = lazy(() =>
  import('./ReportsView').then((m) => ({ default: m.ReportsView }))
);
export const RiskView = lazy(() =>
  import('./RiskView').then((m) => ({ default: m.RiskView }))
);
export const SelfCheckView = lazy(() =>
  import('./SelfCheckView').then((m) => ({ default: m.SelfCheckView }))
);
export const ShadowItView = lazy(() =>
  import('./ShadowItView').then((m) => ({ default: m.ShadowItView }))
);
export const SoaView = lazy(() => import('./SoaView').then((m) => ({ default: m.SoaView })));
export const VulnView = lazy(() => import('./VulnView').then((m) => ({ default: m.VulnView })));

// 모달 · 드로어 · 보조 패널
export const NewAssetModal = lazy(() =>
  import('./Modals').then((m) => ({ default: m.NewAssetModal }))
);
export const NewOffboardingModal = lazy(() =>
  import('./Modals').then((m) => ({ default: m.NewOffboardingModal }))
);
export const TenantSettingsModal = lazy(() =>
  import('./Modals').then((m) => ({ default: m.TenantSettingsModal }))
);
export const OffboardingDrawer = lazy(() =>
  import('./OffboardingDrawer').then((m) => ({ default: m.OffboardingDrawer }))
);
export const AiCopilotDrawer = lazy(() =>
  import('./AiCopilotDrawer').then((m) => ({ default: m.AiCopilotDrawer }))
);
export const PlatformAdminConsole = lazy(() =>
  import('./PlatformAdminConsole').then((m) => ({ default: m.PlatformAdminConsole }))
);
