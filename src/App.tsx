import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronsUpDown,
  Eye,
  EyeOff,
  FileCheck2,
  KeyRound,
  LockKeyhole,
  Menu,
  Printer,
  Scale,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserSearch,
  X,
} from 'lucide-react';
import { AiCopilotDrawer } from './components/AiCopilotDrawer';
import { ApprovalsView } from './components/ApprovalsView';
import { AssetsView } from './components/AssetsView';
import { AuditLogView, MembersView } from './components/AuditAndMembersView';
import { ChecklistAdminView } from './components/ChecklistAdminView';
import { ChecklistsView } from './components/ChecklistsView';
import type { AdminCatalogTab } from './components/ChecklistAdminView';
import { ComplianceView } from './components/ComplianceView';
import { LifecycleView } from './components/LifecycleView';
import { DashboardView } from './components/DashboardView';
import type { NavTab, BadgeCounts } from './components/DashboardView';
import {
  NewAssetModal,
  NewOffboardingModal,
  TenantSettingsModal,
} from './components/Modals';
import { OffboardingDrawer } from './components/OffboardingDrawer';
import { OrganizationView } from './components/OrganizationView';
import { OffboardingView } from './components/OffboardingView';
import { OpsCenterView } from './components/OpsCenterView';
import { PlatformAdminConsole } from './components/PlatformAdminConsole';
import { PartnerGtmView } from './components/PartnerGtmView';
import { PeriodStatsView } from './components/PeriodStatsView';
import { PrintView } from './components/PrintView';
import { ReportsView } from './components/ReportsView';
import { RiskView } from './components/RiskView';
import { SelfCheckView } from './components/SelfCheckView';
import { ShadowItView } from './components/ShadowItView';
import { SoaView } from './components/SoaView';
import { Sidebar } from './components/Sidebar';
import type { ToastMessage } from './components/StatusBadge';
import { VulnView } from './components/VulnView';
import {
  ApiError,
  actionShadowIt,
  addOffboardingTask,
  aiGenerateExecReport,
  aiPartnerCalibration,
  aiReviewComplianceItem,
  aiTriageOpsText,
  applySelfCheckToSoa,
  approveOffboarding,
  askAiCopilot,
  calibrateBusinessFromPartners,
  changePassword,
  confirmPasswordReset,
  createAsset,
  createComplianceItem,
  createDesignPartner,
  createMember,
  createOffboarding,
  createOffboardingTemplate,
  createOpsReport,
  createScanRule,
  createSelfCheckQuestion,
  findAccount,
  impersonate,
  loginWithPassword,
  logout,
  createShadowIt,
  createSoaControl,
  createVulnerability,
  deleteDesignPartner,
  deleteOffboardingTaskItem,
  deleteOffboardingTemplate,
  deleteOpsReport,
  deleteScanRule,
  deleteSelfCheckQuestion,
  deleteSoaControl,
  deleteVulnerability,
  fetchWorkspace,
  issueDocument,
  requestPasswordReset,
  resetSelfCheckAnswers,
  runAssetScan,
  signup,
  setAuthToken,
  toggleOffboardingTask,
  updateAsset,
  updateBusinessFinancials,
  updateBusinessPricing,
  updateComplianceItem,
  updateDesignPartner,
  updateOffboardingTaskItem,
  updateOffboardingTemplate,
  updateOpsReport,
  updatePeriodStats,
  updateRiskConfig,
  updateRiskTreatment,
  updateScanRule,
  updateSelfCheckAnswer,
  updateSelfCheckQuestion,
  updateSoaControl,
  updateTenantSettings,
  updateVulnerability,
  updateVulnerabilityStatus,
  verifyAuditLogs,
  verifyCoreSprintChecks,
  updateMember,
  deleteMember,
} from './lib/api';
import { PERIOD_LABELS, calculateAssetRisk, formatKoreaTime } from './shared/risk';
import type {
  AssetCategory,
  AssetStatus,
  CiaGrade,
  DocumentType,
  Member,
  PeriodPreset,
  RbacRole,
  RiskTreatmentStrategy,
  SelfCheckAnswer,
  SoaStatus,
  TaskType,
  VulnDomain,
  VulnStatus,
  WorkspaceSnapshot,
} from './shared/types';

const TAB_LABELS: Record<NavTab, string> = {
  organization: '조직 · 임직원',
  checklists: '보안 체크리스트',
  approvals: '신청 · 결재함',
  lifecycle: '자산 · 계정 생명주기',
  reports: '보고 · 감사 증적',
  dashboard: '통합 대시보드',
  ops: '운영현황 보고 센터',
  compliance: '법규 · 컴플라이언스',
  offboarding: '퇴직자 관리 · 체크리스트',
  assets: '정보자산 대장',
  shadowit: '섀도우 IT 통제',
  vuln: '취약점 진단',
  risk: '위험분석 (Risk)',
  soa: '갭분석 & 운영명세서',
  selfcheck: '자가진단 체크리스트',
  checklistAdmin: '점검항목 · 스크립트 관리',
  stats: '기간별 통계 (반기·연도)',
  print: '인쇄 · 공식 결재 양식',
  audit: '감사 로그 (무결성 체인)',
  members: '조직 · 멤버 허브',
  partners: '설계 파트너 · C5/C9 재무',
};

export default function App() {
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [currentMember, setCurrentMember] = useState<Member | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  // 이메일 우선 로그인 · 2단계 회원가입을 위한 단계 상태
  const [loginStage, setLoginStage] = useState<'email' | 'password'>('email');
  const [signupStage, setSignupStage] = useState<1 | 2>(1);
  const [showPassword, setShowPassword] = useState(false);
  // 플랫폼 관리자 콘솔은 이용자 인증과 분리된 해시 경로(#platform-admin)로 진입한다.
  const [adminConsoleOpen, setAdminConsoleOpen] = useState(
    () => typeof window !== 'undefined' && window.location.hash === '#platform-admin'
  );
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupDept, setSignupDept] = useState('');
  const [signupBootstrapToken, setSignupBootstrapToken] = useState('');


  const [signingUp, setSigningUp] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [adminCatalogTab, setAdminCatalogTab] = useState<AdminCatalogTab>('RULES');
  const [activePrintDoc, setActivePrintDoc] = useState<DocumentType>('ASSET');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [operatorMenuOpen, setOperatorMenuOpen] = useState(false);
  const [periodFilter, setPeriodFilter] = useState<PeriodPreset>('ALL');
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [pwOld, setPwOld] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [changingPw, setChangingPw] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [sendingReset, setSendingReset] = useState(false);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [resetToken, setResetToken] = useState<string | null>(null);
  // 이메일로 받은 코드를 직접 입력하는 모드(셀프서비스 재설정)
  const [manualResetCode, setManualResetCode] = useState(false);
  const [resetPw, setResetPw] = useState('');
  const [resetPwConfirm, setResetPwConfirm] = useState('');
  const [resetDone, setResetDone] = useState(false);

  const [showFindAccount, setShowFindAccount] = useState(false);
  const [findEmail, setFindEmail] = useState('');
  const [findingAccount, setFindingAccount] = useState(false);
  const [findError, setFindError] = useState<string | null>(null);
  // 계정 찾기 결과: 서버는 이제 관리자 전달 안내 메시지만 반환한다(계정 상세 리크 방지).
  const [foundAccount, setFoundAccount] = useState<{ message: string } | null>(null);

  const [drawerOffboardingId, setDrawerOffboardingId] = useState<string | null>(null);
  const [offboardingModalOpen, setOffboardingModalOpen] = useState(false);
  const [defaultOffboardingMemberId, setDefaultOffboardingMemberId] = useState<string | null>(
    null
  );
  const [assetModalOpen, setAssetModalOpen] = useState(false);
  const [tenantModalOpen, setTenantModalOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCopilotOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // 해시 경로로 관리자 콘솔에 진입/이탈할 수 있게 동기화한다.
  useEffect(() => {
    const sync = () => setAdminConsoleOpen(window.location.hash === '#platform-admin');
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  // P1~P5 화면 공통: 서버 상태 재조회 후 워크스페이스 동기화
  const fetchWorkspaceAndSet = useCallback(async () => {
    setWorkspace(await fetchWorkspace());
  }, []);

  const addToast = useCallback(
    (message: string, tone: ToastMessage['tone'] = 'success') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, message, tone }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
    },
    []
  );

  // 세션 멤버를 화면에 반영하고, 임시(초기·재설정) 비밀번호면 내설정 모달을 강제로 연다.
  const applySessionMember = useCallback((member: Member) => {
    setCurrentMember(member);
    if (member.mustChangePassword) setPasswordModalOpen(true);
  }, []);

  // 자동 로그인 없이 이메일+비밀번호로만 세션을 시작한다
  const handleLogin = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    setLoggingIn(true);
    setLoadError(null);
    try {
      const session = await loginWithPassword(loginEmail, loginPassword);
      // 인증 성공과 워크스페이스 로딩을 분리해, 초기화 실패 시 오래된 Bearer 토큰이
      // 클라이언트에 남거나 로그인 성공을 실패로 오인하지 않도록 한다.
      const nextWorkspace = await fetchWorkspace();
      setWorkspace(nextWorkspace);
      applySessionMember(session.member);
      setLoginPassword('');
    } catch (err) {
      setAuthToken(null);
      setWorkspace(null);
      setCurrentMember(null);
      setLoadError(err instanceof Error ? err.message : '로그인에 실패했습니다.');
    } finally {
      setLoggingIn(false);
    }
  }, [loginEmail, loginPassword, applySessionMember]);

  // 실제 회원가입: 이메일+비밀번호(+이름/부서)로 계정을 만들고 즉시 로그인한다
  const handleSignup = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    setSigningUp(true);
    setLoadError(null);
    let accountCreated = false;
    try {
      const session = await signup({
        name: signupName,
        email: signupEmail,
        password: signupPassword,
        dept: signupDept,
        bootstrapToken: signupBootstrapToken,
        rbacRole: 'VIEWER',
      });
      accountCreated = true;
      // 계정 생성이 끝난 뒤 워크스페이스를 확인한다. 후속 조회 실패를 가입 실패로
      // 오인해 중복 가입을 시도하지 않도록 로그인 복구 경로를 안내한다.
      const nextWorkspace = await fetchWorkspace();
      setWorkspace(nextWorkspace);
      applySessionMember(session.member);
      setAuthMode('login');
      setSignupPassword('');
    } catch (err) {
      setAuthToken(null);
      setWorkspace(null);
      setCurrentMember(null);
      if (accountCreated) {
        setAuthMode('login');
        setLoginEmail(signupEmail.trim().toLowerCase());
        setLoginPassword(signupPassword);
        setLoginStage('password');
        setLoadError('계정은 생성되었습니다. 워크스페이스 초기화에 실패했으므로 같은 이메일과 비밀번호로 로그인해 주세요. 다시 회원가입하지 마세요.');
      } else {
        setLoadError(err instanceof Error ? err.message : '회원가입에 실패했습니다.');
      }
    } finally {
      setSigningUp(false);
    }
  }, [signupName, signupEmail, signupPassword, signupDept, signupBootstrapToken, applySessionMember]);

  // 인증 폼 제출 라우터: 로그인은 이메일→비밀번호, 회원가입은 계정정보→소속정보 2단계로 진행한다.
  const handleAuthSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      setLoadError(null);
      if (authMode === 'login') {
        if (loginStage === 'email') {
          if (!loginEmail.trim()) {
            setLoadError('업무용 이메일을 입력해 주세요.');
            return;
          }
          setLoginStage('password');
          return;
        }
        void handleLogin(e);
        return;
      }
      if (signupStage === 1) {
        if (!signupName.trim() || !signupEmail.trim()) {
          setLoadError('이름과 업무용 이메일을 입력해 주세요.');
          return;
        }
        if (signupPassword.length < 12) {
          setLoadError('비밀번호는 12자 이상이어야 합니다.');
          return;
        }
        setSignupStage(2);
        return;
      }
      void handleSignup(e);
    },
    [
      authMode,
      loginStage,
      loginEmail,
      signupStage,
      signupName,
      signupEmail,
      signupPassword,
      handleLogin,
      handleSignup,
    ]
  );

  // 로그아웃: 서버 세션을 종료하고 클라이언트 인증 상태를 로그인 화면으로 되돌린다(U-04).
  const handleLogout = useCallback(async () => {
    try {
      // 서버에 세션 폐기를 알리고, 화면의 인증 정보를 항상 지운다.
      await logout();
    } catch {
      // 토큰 제거는 logout() 내부(finally)에서 보장되므로 실패와 무관하게 상태만 정리한다.
    }
    setCurrentMember(null);
    setWorkspace(null);
    setAuthMode('login');
    setLoginStage('email');
    setSignupStage(1);
    setLoginPassword('');
    setShowPassword(false);
    setLoadError(null);
  }, []);

  // 본인 비밀번호 변경: 현재 비밀번호 확인 후 새 비밀번호(12자 이상)로 교체
  const handlePasswordChange = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setChangingPw(true);
      setPwError(null);
      try {
        const res = await changePassword(pwOld, pwNew);
        if (!res.ok) throw new Error('비밀번호 변경에 실패했습니다.');
        addToast('비밀번호가 변경되었습니다. 다음 로그인부터 새 비밀번호를 사용하세요.', 'success');
        // 강제 변경 모달을 닫고 서버의 임시 비밀번호 플래그와 클라이언트 상태를 동기화한다.
        setCurrentMember((prev) => (prev ? { ...prev, mustChangePassword: false } : prev));
        setPasswordModalOpen(false);
        setPwOld('');
        setPwNew('');
      } catch (err) {
        setPwError(err instanceof Error ? err.message : '비밀번호 변경에 실패했습니다.');
      } finally {
        setChangingPw(false);
      }
    },
    [pwOld, pwNew, addToast]
  );

  // 비밀번호 재설정 요청: 이메일 입력 -> 토큰 발급(개발 환경은 응답에 토큰 포함, 운영은 이메일 발송 시뮬레이션)
  const handleRequestPasswordReset = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setSendingReset(true);
      setForgotError(null);
      try {
        const res = await requestPasswordReset(forgotEmail);
        if (res.token) {
          // 개발 환경: 토큰이 반환되면 재설정 단계로 전환
          setResetToken(res.token);
          setResetDone(false);
          setResetPw('');
          setResetPwConfirm('');
          setForgotError(null);
        } else {
          addToast(res.message, 'success');
          setShowForgotPassword(false);
          setForgotEmail('');
        }
      } catch (err) {
        setForgotError(err instanceof Error ? err.message : '비밀번호 재설정 요청에 실패했습니다.');
      } finally {
        setSendingReset(false);
      }
    },
    [forgotEmail, addToast]
  );

  // 비밀번호 재설정 확인: 토큰 + 새 비밀번호
  const handleConfirmReset = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!resetToken) return;
      if (resetPw.length < 12) {
        setForgotError('새 비밀번호는 12자 이상이어야 합니다.');
        return;
      }
      if (resetPw !== resetPwConfirm) {
        setForgotError('새 비밀번호와 확인이 일치하지 않습니다.');
        return;
      }
      setSendingReset(true);
      setForgotError(null);
      try {
        await confirmPasswordReset(resetToken, resetPw);
        setResetDone(true);
        addToast('비밀번호가 재설정되었습니다.', 'success');
      } catch (err) {
        setForgotError(err instanceof Error ? err.message : '비밀번호 재설정 실패');
      } finally {
        setSendingReset(false);
      }
    },
    [resetToken, resetPw, resetPwConfirm, addToast]
  );

  // 비밀번호 찾기 모달 전체 초기화
  const closeForgotModal = useCallback(() => {
    setShowForgotPassword(false);
    setForgotEmail('');
    setForgotError(null);
    setResetToken(null);
    setManualResetCode(false);
    setResetPw('');
    setResetPwConfirm('');
    setResetDone(false);
  }, []);

  // 계정 찾기: 이메일로 가입된 계정이 있으면 관리자에게 텔레그램으로 상세 정보를 전달하고,
  // 클라이언트에는 접수 완료 안내만 보여 준다(계정 상세 리크 방지).
  const handleFindAccount = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setFindingAccount(true);
      setFindError(null);
      try {
        const res = await findAccount(findEmail);
        setFoundAccount({ message: res.message });
      } catch (err) {
        setFindError(err instanceof Error ? err.message : '계정 찾기에 실패했습니다.');
      } finally {
        setFindingAccount(false);
      }
    },
    [findEmail]
  );

  const handleActionError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError) {
        // 서버가 임시 비밀번호를 감지해 막은 요청이면 변경 모달을 다시 띄운다.
        if (err.code === 'PASSWORD_CHANGE_REQUIRED') {
          setPasswordModalOpen(true);
          setCurrentMember((prev) => (prev ? { ...prev, mustChangePassword: true } : prev));
        }
        addToast(err.message, err.status === 403 || err.status === 422 ? 'error' : 'warning');
      } else if (err instanceof Error) {
        addToast(err.message, 'error');
      } else {
        addToast('요청 처리 중 오류가 발생했습니다.', 'error');
      }
    },
    [addToast]
  );

  const badges = useMemo<BadgeCounts>(() => {
    if (!workspace) {
      return {
        offboarding: 0,
        assets: 0,
        shadowit: 0,
        vuln: 0,
        risk: 0,
        ops: 0,
        compliance: 0,
        alerts: [],
      };
    }
    const activeOffs = workspace.offboardings.filter((o) => o.status !== '승인완료');
    const unapprovedShadows = workspace.shadowIts.filter(
      (s) => s.status === '미승인(탐지)' || s.status === '검토중'
    );
    const openVulns = workspace.vulnerabilities.filter(
      (v) => v.status !== '조치완료' && v.status !== '예외승인'
    );
    const highOpenVulns = openVulns.filter((v) => v.severity === '상');
    const unacceptableRisks = workspace.assets.filter(
      (a) =>
        calculateAssetRisk(a, workspace.vulnerabilities, workspace.tenant).isUnacceptable
    );

    const notifAlerts: Array<{ id: string; title: string; sub: string; tab: NavTab }> = [];
    for (const off of activeOffs) {
      const emp = workspace.members.find((m) => m.id === off.memberId);
      const pending = off.tasks.filter((t) => !t.completed).length;
      if (pending > 0) {
        notifAlerts.push({
          id: off.id,
          title: `${emp?.name ?? off.memberId} (${emp?.dept ?? '-'}) 미완료 통제 ${pending}건`,
          sub: `퇴직예정일 ${off.resignationDate}`,
          tab: 'offboarding',
        });
      }
    }
    for (const s of unapprovedShadows) {
      if (s.riskLevel === '상') {
        notifAlerts.push({
          id: s.id,
          title: `[섀도우 IT] ${s.appName} (${s.dept})`,
          sub: `${s.discoveredVia} 탐지 · ${s.status}`,
          tab: 'shadowit',
        });
      }
    }
    for (const v of highOpenVulns) {
      notifAlerts.push({
        id: v.id,
        title: `[${v.id}] ${v.title}`,
        sub: `대상 자산 ${v.assetId} · 심각도 상`,
        tab: 'vuln',
      });
    }

    const openOps = workspace.opsReports.filter(
      (r) => r.stage === '접수됨' || r.stage === '관찰중'
    ).length;
    const complianceGaps = workspace.complianceItems.filter(
      (c) => c.status === '미준수' || c.status === '보완필요'
    ).length;

    return {
      offboarding: activeOffs.length,
      assets: workspace.assets.length,
      shadowit: unapprovedShadows.length,
      vuln: openVulns.length,
      risk: unacceptableRisks.length,
      ops: openOps,
      compliance: complianceGaps,
      alerts: notifAlerts,
    };
  }, [workspace]);

  const handleSwitchOperator = async (memberId: string) => {
    if (!import.meta.env.DEV) return;
    try {
      const session = await impersonate(memberId);
      applySessionMember(session.member);
      const data = await fetchWorkspace();
      setWorkspace(data);
      setOperatorMenuOpen(false);
      addToast(
        `${session.member.name} (${session.member.rbacRole}) 세션으로 전환되었습니다.`,
        'info'
      );
    } catch (err) {
      handleActionError(err);
    }
  };

  const handleUpdateMember = async (
    memberId: string,
    payload: {
      name: string;
      email: string;
      dept: string;
      roleTitle: string;
      rbacRole: RbacRole;
      status?: string;
      password?: string;
    }
  ) => {
    const res = await updateMember(memberId, payload);
    setWorkspace(res.workspace);
  };

  const handleDeleteMember = async (memberId: string) => {
    const res = await deleteMember(memberId);
    setWorkspace(res.workspace);
  };

  const handleExportAssetsCsv = () => {
    if (!workspace) return;
    const headers = [
      '자산번호',
      '분류',
      '자산명',
      '시리얼',
      '장소/부서',
      '책임자',
      'CIA',
      '상태',
      '도입일',
    ];
    const rows = workspace.assets.map((a) => {
      const owner = a.ownerId
        ? workspace.members.find((m) => m.id === a.ownerId)?.name ?? '지정됨'
        : '미지정';
      return [
        a.id,
        a.category,
        `"${a.name.replace(/"/g, '""')}"`,
        a.serial,
        `"${a.location.replace(/"/g, '""')}"`,
        owner,
        a.cia,
        a.status,
        a.acquiredAt,
      ].join(',');
    });
    const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${workspace.tenant.docPrefix}_2026_정보자산관리대장.csv`;
    a.click();
    URL.revokeObjectURL(url);
    addToast('정보자산 관리대장 CSV 파일이 다운로드되었습니다.', 'success');
  };

  const handleExportAuditJson = () => {
    if (!workspace) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      tenant: workspace.tenant.name,
      verification: workspace.auditVerification,
      logs: workspace.auditLogs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${workspace.tenant.docPrefix}_audit_chain_export.json`;
    a.click();
    URL.revokeObjectURL(url);
    addToast('무결성 검증 정보가 포함된 감사 로그 JSON이 다운로드되었습니다.', 'success');
  };

  // 인증 보조 모달(비밀번호 찾기/계정 찾기): 모든 렌더 분기(로그인/로딩/오류/대시보드)에서 표시
  const authAuxModals = (
    <>
      {/* 비밀번호 찾기 모달 */}
      {showForgotPassword && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-navy/60 backdrop-blur-[1px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="forgot-password-title"
            className="w-full max-w-md bg-surface rounded-xl border border-line shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-brand-soft text-brand flex items-center justify-center shrink-0">
                  <KeyRound className="w-4 h-4" />
                </div>
                <div>
                  <h2 id="forgot-password-title" className="text-sm font-bold text-ink">
                    비밀번호 재설정
                  </h2>
                  <p className="mt-0.5 text-[11px] text-body">
                    이메일로 받은 코드 또는 관리자 요청으로 재설정합니다.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeForgotModal}
                aria-label="비밀번호 재설정 창 닫기"
                className="p-1.5 rounded-md text-muted hover:text-ink hover:bg-line-soft transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {resetDone ? (
              <div className="space-y-4 py-1 text-center">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-bold text-ink">비밀번호가 재설정되었습니다</p>
                  <p className="mt-1 text-xs leading-relaxed text-body">
                    새 비밀번호로 로그인한 뒤 내설정에서 한 번 더 변경해 주세요.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    closeForgotModal();
                    setAuthMode('login');
                    setLoadError(null);
                  }}
                  className="w-full py-2.5 px-3 rounded-lg bg-brand hover:bg-brand-strong text-white text-xs font-semibold"
                >
                  새 비밀번호로 로그인
                </button>
              </div>
            ) : resetToken !== null ? (
              <>
                <p className="text-xs leading-relaxed text-body">
                  재설정 코드와 새 비밀번호를 입력하세요. 코드는 이메일로 발송되며 1시간 동안
                  유효합니다.
                </p>
                <form onSubmit={(e) => void handleConfirmReset(e)} className="space-y-3">
                  <label className="block text-xs font-semibold text-body-strong">
                    재설정 코드
                    <input
                      type="text"
                      required
                      readOnly={!manualResetCode}
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      placeholder={manualResetCode ? '이메일로 받은 코드 입력' : undefined}
                      className={`mt-1 w-full rounded-lg border px-3 py-2 text-xs font-mono ${
                        manualResetCode
                          ? 'border-line bg-surface text-ink placeholder:text-muted focus:border-brand'
                          : 'border-line-strong bg-canvas text-body'
                      }`}
                    />
                  </label>
                  <label className="block text-xs font-semibold text-body-strong">
                    새 비밀번호 (12자 이상)
                    <input
                      type="password"
                      required
                      minLength={12}
                      autoComplete="new-password"
                      value={resetPw}
                      onChange={(e) => setResetPw(e.target.value)}
                      placeholder="12자 이상 입력"
                      className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-body-strong">
                    새 비밀번호 확인
                    <input
                      type="password"
                      required
                      minLength={12}
                      autoComplete="new-password"
                      value={resetPwConfirm}
                      onChange={(e) => setResetPwConfirm(e.target.value)}
                      placeholder="새 비밀번호 재입력"
                      className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand"
                    />
                  </label>
                  {forgotError && (
                    <p className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                      {forgotError}
                    </p>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={sendingReset}
                      className="flex-1 py-2 px-3 rounded-lg bg-brand hover:bg-brand/90 text-white text-xs font-semibold disabled:opacity-60"
                    >
                      {sendingReset ? '설정 중...' : '새 비밀번호 저장'}
                    </button>
                    <button
                      type="button"
                      onClick={closeForgotModal}
                      className="py-2 px-3 rounded-lg border border-line text-xs font-semibold text-body"
                    >
                      취소
                    </button>
                  </div>
                </form>
              </>
            ) : (
              <>
                <div className="rounded-lg border border-line-soft bg-canvas px-3.5 py-3 text-[11px] leading-relaxed text-body">
                  가입한 이메일로 재설정 코드를 받거나, 관리자에게 재설정을 요청할 수 있습니다.
                  코드를 받았다면 <strong className="text-body-strong">재설정 코드 입력</strong>으로
                  바로 진행하세요.
                </div>
                <form onSubmit={(e) => void handleRequestPasswordReset(e)} className="space-y-3">
                  <label className="block text-xs font-semibold text-body-strong">
                    이메일
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      placeholder="name@company.com"
                      className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand"
                    />
                  </label>
                  {forgotError && (
                    <p className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                      {forgotError}
                    </p>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={sendingReset}
                      className="flex-1 py-2 px-3 rounded-lg bg-brand hover:bg-brand/90 text-white text-xs font-semibold disabled:opacity-60"
                    >
                      {sendingReset ? '요청 중...' : '재설정 요청'}
                    </button>
                    <button
                      type="button"
                      onClick={closeForgotModal}
                      className="py-2 px-3 rounded-lg border border-line text-xs font-semibold text-body"
                    >
                      취소
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setManualResetCode(true);
                      setResetToken('');
                      setForgotError(null);
                    }}
                    className="w-full text-center text-[11px] font-semibold text-brand hover:underline"
                  >
                    이미 재설정 코드가 있습니다
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {/* 계정 찾기 모달 */}
      {showFindAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-navy/60 backdrop-blur-[1px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="find-account-title"
            className="w-full max-w-md bg-surface rounded-xl border border-line shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-brand-soft text-brand flex items-center justify-center shrink-0">
                  <UserSearch className="w-4 h-4" />
                </div>
                <div>
                  <h2 id="find-account-title" className="text-sm font-bold text-ink">
                    계정 찾기
                  </h2>
                  <p className="mt-0.5 text-[11px] text-body">
                    본인 확인 후 관리자가 계정 정보를 전달합니다.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowFindAccount(false);
                  setFoundAccount(null);
                  setFindEmail('');
                  setFindError(null);
                }}
                aria-label="계정 찾기 창 닫기"
                className="p-1.5 rounded-md text-muted hover:text-ink hover:bg-line-soft transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-lg border border-line-soft bg-canvas px-3.5 py-3 text-[11px] leading-relaxed text-body">
              가입한 이메일을 입력하면 관리자에게 계정 조회 요청이 접수됩니다. 보안을 위해 화면에는
              계정 정보가 표시되지 않습니다.
            </div>
            <form onSubmit={(e) => void handleFindAccount(e)} className="space-y-3">
              <label className="block text-xs font-semibold text-body-strong">
                이메일
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={findEmail}
                  onChange={(e) => setFindEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand"
                />
              </label>
              {findError && (
                <p className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  {findError}
                </p>
              )}
              {foundAccount && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3.5">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                    <CheckCircle2 className="w-3.5 h-3.5" /> 요청 접수 완료
                  </p>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-emerald-700">
                    {foundAccount.message}
                  </p>
                  <p className="mt-2 text-[11px] leading-relaxed text-emerald-700/80">
                    계정 상세 정보는 본인 확인 후 관리자가 전달합니다. 보안을 위해 화면에는 표시하지
                    않습니다.
                  </p>
                </div>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={findingAccount}
                  className="flex-1 py-2 px-3 rounded-lg bg-brand hover:bg-brand/90 text-white text-xs font-semibold disabled:opacity-60"
                >
                  {findingAccount ? '요청 중...' : '계정 정보 요청'}
                </button>
                <button
                  type="button"
                  onClick={() => { setShowFindAccount(false); setFoundAccount(null); setFindEmail(''); setFindError(null); }}
                  className="py-2 px-3 rounded-lg border border-line text-xs font-semibold text-body"
                >
                  닫기
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );

  // 플랫폼 관리자 콘솔: 이용자 인증과 완전히 분리된 화면을 먼저 렌더링한다.
  if (adminConsoleOpen) {
    return (
      <PlatformAdminConsole
        onExit={() => {
          history.pushState(null, '', window.location.pathname);
          setAdminConsoleOpen(false);
        }}
      />
    );
  }

  // 인증되지 않은 사용자에게는 보안 콘솔형 인증 화면을 보여 준다(자동 Owner 로그인 제거)
  if (!currentMember) {
    const isSignup = authMode === 'signup';
    const switchMode = (mode: 'login' | 'signup') => {
      setAuthMode(mode);
      setLoadError(null);
      setLoginStage('email');
      setLoginPassword('');
      setSignupStage(1);
      setShowPassword(false);
    };
    const stepLabel = isSignup
      ? `STEP ${signupStage} / 2`
      : loginStage === 'email'
        ? 'STEP 1 / 2'
        : 'STEP 2 / 2';
    const fieldClass =
      'mt-1.5 w-full rounded-lg border border-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand-ring/60 focus:outline-none';

    return (
      <div className="relative min-h-screen overflow-hidden bg-navy text-white">
        {/* 배경: 도트 그리드 + 브랜드 글로우 */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{
            backgroundImage:
              'linear-gradient(rgba(148,163,184,0.07) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.07) 1px, transparent 1px)',
            backgroundSize: '56px 56px',
          }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -top-40 left-1/2 h-[28rem] w-[44rem] -translate-x-1/2 rounded-full bg-brand/20 blur-3xl"
        />

        <div className="relative mx-auto flex min-h-screen w-full max-w-6xl flex-col px-5 py-7 sm:px-8">
          <header className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand text-white shadow-lg shadow-brand/30">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-bold tracking-tight">SecuFlow</p>
                <p className="text-[10px] font-semibold tracking-[0.2em] text-slate-400">
                  SECURITY OPERATIONS
                </p>
              </div>
            </div>
            <span className="hidden items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-medium text-slate-300 sm:inline-flex">
              <LockKeyhole className="h-3 w-3" />
              B2B 보안 거버넌스 플랫폼
            </span>
          </header>

          <main className="flex flex-1 items-center justify-center py-10">
            <div className="w-full max-w-md">
              <div className="mb-6 text-center">
                <h1 className="text-2xl font-bold tracking-tight text-white">
                  {isSignup ? '보안 워크스페이스 시작하기' : '보안 운영 콘솔에 오신 것을 환영합니다'}
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">
                  {isSignup
                    ? '조직 정보를 등록하면 즉시 전용 워크스페이스가 생성됩니다.'
                    : '업무용 이메일로 인증하고 워크스페이스를 이어서 운영하세요.'}
                </p>
              </div>

              <div className="overflow-hidden rounded-xl border border-white/10 bg-surface text-ink shadow-2xl">
                <div className="flex items-center justify-between gap-3 border-b border-line-soft px-5 py-3.5">
                  <div className="inline-flex rounded-lg bg-canvas p-1" role="tablist" aria-label="인증 모드">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={!isSignup}
                      onClick={() => switchMode('login')}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                        !isSignup ? 'bg-surface text-ink shadow-xs' : 'text-body hover:text-ink'
                      }`}
                    >
                      로그인
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isSignup}
                      onClick={() => switchMode('signup')}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                        isSignup ? 'bg-surface text-ink shadow-xs' : 'text-body hover:text-ink'
                      }`}
                    >
                      회원가입
                    </button>
                  </div>
                  <span className="font-mono text-[10px] font-semibold tracking-wider text-muted">
                    {stepLabel}
                  </span>
                </div>

                <form onSubmit={handleAuthSubmit} className="space-y-4 p-5 sm:p-6">
                  {!isSignup && loginStage === 'email' && (
                    <>
                      <label className="block text-xs font-semibold text-body-strong">
                        업무용 이메일
                        <input
                          type="email"
                          required
                          autoFocus
                          autoComplete="username"
                          value={loginEmail}
                          onChange={(e) => setLoginEmail(e.target.value)}
                          placeholder="name@company.com"
                          className={fieldClass}
                        />
                      </label>
                      <p className="text-[11px] leading-relaxed text-muted">
                        워크스페이스에 등록된 업무용 이메일을 사용하세요.
                      </p>
                      <button
                        type="submit"
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-brand py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-strong"
                      >
                        계속
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </>
                  )}

                  {!isSignup && loginStage === 'password' && (
                    <>
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-canvas px-3 py-2.5">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand text-[10px] font-bold text-white">
                            {loginEmail.slice(0, 1).toUpperCase()}
                          </span>
                          <span className="truncate text-xs text-body">{loginEmail}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setLoginStage('email');
                            setLoginPassword('');
                            setLoadError(null);
                          }}
                          className="shrink-0 text-[11px] font-semibold text-brand hover:underline"
                        >
                          변경
                        </button>
                      </div>
                      <label className="block text-xs font-semibold text-body-strong">
                        비밀번호
                        <div className="relative mt-1.5">
                          <input
                            type={showPassword ? 'text' : 'password'}
                            required
                            autoFocus
                            autoComplete="current-password"
                            value={loginPassword}
                            onChange={(e) => setLoginPassword(e.target.value)}
                            placeholder="비밀번호 입력"
                            className="w-full rounded-lg border border-line bg-surface px-3.5 py-2.5 pr-10 text-sm text-ink placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand-ring/60 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((p) => !p)}
                            aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 표시'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted hover:bg-line-soft hover:text-body"
                          >
                            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </label>
                      <div className="flex items-center justify-between text-[11px]">
                        <button
                          type="button"
                          onClick={() => setShowForgotPassword(true)}
                          className="font-semibold text-brand hover:underline"
                        >
                          비밀번호를 잊으셨나요?
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowFindAccount(true)}
                          className="text-body hover:text-ink"
                        >
                          계정 정보 확인
                        </button>
                      </div>
                      <button
                        type="submit"
                        disabled={loggingIn}
                        className="w-full rounded-lg bg-brand py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-strong disabled:opacity-60"
                      >
                        {loggingIn ? '인증 중...' : '로그인'}
                      </button>
                    </>
                  )}

                  {isSignup && signupStage === 1 && (
                    <>
                      <div className="flex gap-1.5" aria-hidden>
                        <span className="h-1 flex-1 rounded-full bg-brand" />
                        <span className="h-1 flex-1 rounded-full bg-line" />
                      </div>
                      <label className="block text-xs font-semibold text-body-strong">
                        이름
                        <input
                          type="text"
                          required
                          autoFocus
                          value={signupName}
                          onChange={(e) => setSignupName(e.target.value)}
                          placeholder="홍길동"
                          className={fieldClass}
                        />
                      </label>
                      <label className="block text-xs font-semibold text-body-strong">
                        업무용 이메일
                        <input
                          type="email"
                          required
                          autoComplete="email"
                          value={signupEmail}
                          onChange={(e) => setSignupEmail(e.target.value)}
                          placeholder="name@company.com"
                          className={fieldClass}
                        />
                      </label>
                      <label className="block text-xs font-semibold text-body-strong">
                        비밀번호
                        <div className="relative mt-1.5">
                          <input
                            type={showPassword ? 'text' : 'password'}
                            required
                            minLength={12}
                            autoComplete="new-password"
                            value={signupPassword}
                            onChange={(e) => setSignupPassword(e.target.value)}
                            placeholder="12자 이상 입력"
                            className="w-full rounded-lg border border-line bg-surface px-3.5 py-2.5 pr-10 text-sm text-ink placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand-ring/60 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((p) => !p)}
                            aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 표시'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted hover:bg-line-soft hover:text-body"
                          >
                            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </label>
                      <p className="text-[11px] leading-relaxed text-muted">
                        12자 이상 · 영문/숫자/특수문자 조합을 권장합니다.
                      </p>
                      <button
                        type="submit"
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-brand py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-strong"
                      >
                        다음
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </>
                  )}

                  {isSignup && signupStage === 2 && (
                    <>
                      <div className="flex gap-1.5" aria-hidden>
                        <span className="h-1 flex-1 rounded-full bg-brand" />
                        <span className="h-1 flex-1 rounded-full bg-brand" />
                      </div>
                      <div className="rounded-lg border border-line-soft bg-canvas px-3.5 py-3 text-[11px] leading-relaxed text-body">
                        <p className="font-semibold text-body-strong">
                          {signupName} · {signupEmail}
                        </p>
                        <p className="mt-0.5">부서 정보를 입력하면 워크스페이스가 생성됩니다.</p>
                      </div>
                      <label className="block text-xs font-semibold text-body-strong">
                        부서 (선택)
                        <input
                          type="text"
                          autoFocus
                          value={signupDept}
                          onChange={(e) => setSignupDept(e.target.value)}
                          placeholder="예: 보안팀"
                          className={fieldClass}
                        />
                      </label>
                      <label className="block text-xs font-semibold text-body-strong">
                        최초 관리자 등록 코드
                        <input
                          type="password"
                          autoComplete="off"
                          value={signupBootstrapToken}
                          onChange={(e) => setSignupBootstrapToken(e.target.value)}
                          placeholder="최초 워크스페이스 생성 시 운영자가 발급한 코드"
                          className={fieldClass}
                        />
                      </label>
                      <p className="text-[11px] leading-relaxed text-muted">
                        첫 계정은 운영자가 발급한 등록 코드가 있어야 관리자(OWNER)로 생성됩니다. 이후 가입 계정은 열람자
                        권한이며, 플랫폼 관리자 계정은 별도 관리자 콘솔에서만 발급·수정됩니다.
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSignupStage(1);
                            setLoadError(null);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-2.5 text-xs font-semibold text-body hover:bg-canvas"
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                          이전
                        </button>
                        <button
                          type="submit"
                          disabled={signingUp}
                          className="flex-1 rounded-lg bg-brand py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-strong disabled:opacity-60"
                        >
                          {signingUp ? '생성 중...' : '워크스페이스 만들기'}
                        </button>
                      </div>
                    </>
                  )}

                  {loadError && (
                    <p
                      role="alert"
                      className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] leading-relaxed text-rose-700"
                    >
                      {loadError}
                    </p>
                  )}
                </form>
              </div>

              <ul className="mt-6 grid grid-cols-3 gap-2 text-center text-[10px] leading-relaxed text-slate-400">
                <li className="rounded-lg border border-white/5 bg-white/5 px-2 py-2">
                  멀티테넌트 격리
                </li>
                <li className="rounded-lg border border-white/5 bg-white/5 px-2 py-2">
                  SHA-256 감사 체인
                </li>
                <li className="rounded-lg border border-white/5 bg-white/5 px-2 py-2">
                  RBAC 접근 통제
                </li>
              </ul>
            </div>
          </main>

          <footer className="flex flex-col items-center gap-2 text-center text-[10px] tracking-wide text-slate-500">
            <button
              type="button"
              onClick={() => {
                window.location.hash = 'platform-admin';
                setAdminConsoleOpen(true);
              }}
              className="text-slate-400 underline-offset-2 transition-colors hover:text-slate-200 hover:underline"
            >
              플랫폼 관리자 콘솔
            </button>
            <span>© 2026 SecuFlow · ISMS-P 대응 통합 보안 거버넌스</span>
          </footer>
        </div>
        {authAuxModals}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-surface rounded-xl border border-line p-6 space-y-4">
          <div className="h-5 w-40 bg-line rounded animate-pulse" />
          <div className="h-4 w-full bg-line-soft rounded animate-pulse" />
          <div className="h-4 w-3/4 bg-line-soft rounded animate-pulse" />
          <p className="text-xs text-body">보안 워크스페이스 및 감사 체인 검증 중...</p>
        </div>
      </div>
    );
  }

  if (loadError || !workspace || !currentMember) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-surface rounded-xl border border-rose-200 p-6 space-y-4 text-center">
          <ShieldAlert className="w-8 h-8 text-rose-600 mx-auto" />
          <h1 className="text-base font-bold text-ink">워크스페이스 연결 오류</h1>
          <p className="text-xs text-body">{loadError ?? '세션을 시작할 수 없습니다.'}</p>
          <button
            type="button"
            onClick={() => { setLoadError(null); setCurrentMember(null); setWorkspace(null); }}
            className="px-4 py-2 rounded-lg bg-brand text-white text-xs font-semibold"
          >
            다시 시도
          </button>
        </div>
      </div>
    );
  }

  const navigate = (tab: NavTab) => {
    setActiveTab(tab);
    setMobileSidebarOpen(false);
    setNotifOpen(false);
  };

  const openChecklistAdmin = (subTab: AdminCatalogTab) => {
    setAdminCatalogTab(subTab);
    navigate('checklistAdmin');
  };

  const isAdmin =
    currentMember.rbacRole === 'OWNER' || currentMember.rbacRole === 'SECURITY_ADMIN';

  // 운영사(플랫폼 사업자) 내부 워크스페이스 여부: 설계 파트너 등 운영사 전용 메뉴 노출 여부를 판단한다(U-07).
  const isOperatorWorkspace = workspace.tenant.isInternal === true;

  return (
    <div className="flex h-screen overflow-hidden bg-canvas">
      <Sidebar
        activeTab={activeTab}
        onNavigate={navigate}
        workspace={workspace}
        currentMember={currentMember}
        badges={badges}
        isOperatorWorkspace={isOperatorWorkspace}
        mobileSidebarOpen={mobileSidebarOpen}
        onCloseMobileSidebar={() => setMobileSidebarOpen(false)}
        onOpenTenantSettings={() => setTenantModalOpen(true)}
        onChangePassword={() => setPasswordModalOpen(true)}
        onLogout={handleLogout}
      />

      {/* 비밀번호 변경 모달 */}
      {passwordModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-navy/60 backdrop-blur-[1px]">
          <div className="w-full max-w-sm bg-card rounded-xl border border-default shadow-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-brand" />
              <h2 className="text-base font-bold text-strong">내설정 · 비밀번호 변경</h2>
            </div>
            {currentMember?.mustChangePassword ? (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 leading-relaxed">
                현재 임시(초기·재설정) 비밀번호로 로그인했습니다. 보안을 위해 새 비밀번호(12자
                이상)로 변경하기 전에는 다른 기능을 사용할 수 없습니다.
              </p>
            ) : (
              <p className="text-xs text-body leading-relaxed">
                관리자에게 전달받은 초기 비밀번호로 로그인했다면 지금 새 비밀번호(12자 이상)로
                변경하세요. 사이드바 하단의 이름을 클릭하면 언제든 다시 열 수 있습니다.
              </p>
            )}
            <form onSubmit={(e) => void handlePasswordChange(e)} className="space-y-3">
              <label className="block text-xs font-semibold text-body-strong">
                현재 비밀번호
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={pwOld}
                  onChange={(e) => setPwOld(e.target.value)}
                  placeholder="현재 비밀번호 입력"
                  className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand"
                />
              </label>
              <label className="block text-xs font-semibold text-body-strong">
                새 비밀번호
                <input
                  type="password"
                  required
                  minLength={12}
                  autoComplete="new-password"
                  value={pwNew}
                  onChange={(e) => setPwNew(e.target.value)}
                  placeholder="12자 이상 입력"
                  className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand"
                />
              </label>
              {pwError && (
                <p className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  {pwError}
                </p>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={changingPw}
                  className="flex-1 py-2 px-3 rounded-lg bg-brand hover:bg-brand/90 text-white text-xs font-semibold disabled:opacity-60"
                >
                  {changingPw ? '변경 중...' : '변경'}
                </button>
                {/* 임시 비밀번호 강제 변경 중에는 취소할 수 없다(다른 기능은 서버에서 차단됨) */}
                {!currentMember?.mustChangePassword && (
                  <button
                    type="button"
                    onClick={() => setPasswordModalOpen(false)}
                    className="py-2 px-3 rounded-lg border border-line text-xs font-semibold text-body"
                  >
                    취소
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Header */}
        <header className="no-print h-16 bg-surface border-b border-line px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="메뉴 열기"
              className="lg:hidden p-2 rounded-lg text-body hover:bg-line-soft"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 text-xs text-body min-w-0 truncate">
              <Building2 className="w-4 h-4 text-brand shrink-0" />
              <span className="font-semibold text-ink whitespace-nowrap">
                {workspace.tenant.name}
              </span>
              <span aria-hidden="true">/</span>
              <span className="text-body whitespace-nowrap truncate">
                {TAB_LABELS[activeTab]}
              </span>
              <span aria-hidden="true" className="hidden md:inline">
                ·
              </span>
              <span className="hidden md:inline font-mono text-body whitespace-nowrap">
                접두사 {workspace.tenant.docPrefix}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line bg-canvas text-xs font-medium text-body-strong">
              <Calendar className="w-3.5 h-3.5 text-body" />
              <select
                aria-label="조회 기간"
                value={periodFilter}
                onChange={(e) => {
                  const next = e.target.value as PeriodPreset;
                  setPeriodFilter(next);
                  addToast(`조회 기준 기간이 '${PERIOD_LABELS[next]}'로 변경되었습니다.`, 'info');
                }}
                className="bg-transparent focus:outline-none cursor-pointer"
              >
                <option value="ALL">전체 기간</option>
                <option value="RECENT_30">최근 30일</option>
                <option value="2026-2H">2026년 하반기 (2H)</option>
                <option value="2026-1H">2026년 상반기 (1H)</option>
                <option value="2026-YEAR">2026년 연간</option>
                <option value="2025-2H">2025년 하반기 (2H)</option>
                <option value="2025-1H">2025년 상반기 (1H)</option>
                <option value="2025-YEAR">2025년 연간</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setCopilotOpen(true)}
              aria-label="AI 보안 코파일럿 열기 (Ctrl+K)"
              title="AI 보안 코파일럿 (Ctrl+K / Cmd+K)"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand hover:bg-brand-strong text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI 코파일럿</span>
              <span className="hidden md:inline text-[10px] opacity-80 font-mono">⌘K</span>
            </button>

            <button
              type="button"
              onClick={() => setTenantModalOpen(true)}
              aria-label="조직 및 보안 정책 설정"
              title="조직 및 보안 정책 설정"
              className="p-2 rounded-lg border border-line bg-surface text-body hover:bg-canvas"
            >
              <Settings className="w-4 h-4" />
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((p) => !p)}
                aria-label="보안 알림"
                className="relative p-2 rounded-lg border border-line bg-surface text-body hover:bg-canvas"
              >
                <Bell className="w-4 h-4" />
                {badges.alerts.length > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {badges.alerts.length}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-surface rounded-xl shadow-xl border border-line p-3 z-50">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-line-soft text-xs">
                    <span className="font-bold text-ink">보안 위험 감지 알림</span>
                    <span className="text-rose-600 font-semibold tabular-nums">
                      {badges.alerts.length}건
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-64 overflow-y-auto">
                    {badges.alerts.length === 0 ? (
                      <div className="py-4 text-center text-xs text-muted">
                        미조치 보안 알림이 없습니다.
                      </div>
                    ) : (
                      badges.alerts.map((al) => (
                        <button
                          key={al.id}
                          type="button"
                          onClick={() => navigate(al.tab)}
                          className="w-full text-left p-2 rounded-lg bg-canvas hover:bg-line-soft text-xs"
                        >
                          <div className="font-semibold text-ink">{al.title}</div>
                          <div className="text-[11px] text-body mt-0.5">{al.sub}</div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Scrollable Workspace */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <div className="max-w-[1380px] mx-auto">
            {activeTab === 'organization' && workspace && (
              <OrganizationView
                workspace={workspace}
                canManage={isAdmin}
                onToast={addToast}
                onRefresh={fetchWorkspaceAndSet}
              />
            )}
            {activeTab === 'checklists' && workspace && (
              <ChecklistsView
                workspace={workspace}
                currentMemberId={currentMember.id}
                canManage={isAdmin}
                onToast={addToast}
                onRefresh={fetchWorkspaceAndSet}
              />
            )}
            {activeTab === 'approvals' && workspace && (
              <ApprovalsView
                workspace={workspace}
                currentMemberId={currentMember.id}
                canManage={isAdmin}
                onToast={addToast}
                onRefresh={fetchWorkspaceAndSet}
              />
            )}
            {activeTab === 'lifecycle' && workspace && (
              <LifecycleView
                workspace={workspace}
                canManage={isAdmin}
                onToast={addToast}
                onRefresh={fetchWorkspaceAndSet}
              />
            )}
            {activeTab === 'reports' && workspace && (
              <ReportsView
                workspace={workspace}
                canManage={isAdmin}
                onToast={addToast}
                onRefresh={fetchWorkspaceAndSet}
              />
            )}
            {activeTab === 'dashboard' && (
              <DashboardView
                workspace={workspace}
                periodFilter={periodFilter}
                onNavigate={navigate}
                onOpenNewAsset={() => setAssetModalOpen(true)}
                onOpenCopilot={() => setCopilotOpen(true)}
                onOpenOffboardingDrawer={(id) => setDrawerOffboardingId(id)}
                onOpenTenantSettings={() => setTenantModalOpen(true)}
                onQuickCompleteTask={async (offId, taskId) => {
                  try {
                    const res = await toggleOffboardingTask(offId, taskId, true);
                    setWorkspace(res.workspace);
                    addToast('퇴직 통제 항목이 완료 처리되어 자산 상태와 동기화되었습니다.');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onQuickCloseVuln={async (vulnId) => {
                  try {
                    const res = await updateVulnerabilityStatus(vulnId, {
                      status: '조치완료',
                    });
                    setWorkspace(res.workspace);
                    addToast(
                      `${vulnId} 취약점이 조치완료 처리되어 위험 점수가 재계산되었습니다.`
                    );
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onQuickBlockShadowIt={async (shadowId) => {
                  try {
                    const res = await actionShadowIt(shadowId, 'BLOCK');
                    setWorkspace(res.workspace);
                    addToast(`${shadowId} 비인가 서비스 접근이 차단·회수 처리되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onExportAssetsCsv={handleExportAssetsCsv}
                currentMemberId={currentMember.id}
              />
            )}

            {activeTab === 'ops' && (
              <OpsCenterView
                workspace={workspace}
                canWrite={
                  isAdmin || currentMember.rbacRole === 'ASSET_OWNER'
                }
                canApprove={isAdmin}
                periodLabel={PERIOD_LABELS[periodFilter]}
                onCreateReport={async (payload) => {
                  try {
                    const res = await createOpsReport(payload);
                    setWorkspace(res.workspace);
                    addToast(`운영현황 [${res.report.id}]가 등록되었습니다.`);
                    return res.report;
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onUpdateReport={async (id, payload) => {
                  try {
                    const res = await updateOpsReport(id, payload);
                    setWorkspace(res.workspace);
                    addToast(`운영현황 [${id}]가 업데이트되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onDeleteReport={async (id) => {
                  try {
                    const res = await deleteOpsReport(id);
                    setWorkspace(res.workspace);
                    addToast(`운영현황 [${id}]가 삭제되었습니다.`, 'info');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onAiTriage={(rawText, titleHint) =>
                  aiTriageOpsText(rawText, titleHint)
                }
                onAiGenerateExecReport={(pLabel, notes) =>
                  aiGenerateExecReport(pLabel, notes)
                }
                onIssueExecReport={async (brief) => {
                  try {
                    const res = await issueDocument('EXEC_REPORT', brief);
                    setWorkspace(res.workspace);
                    setActivePrintDoc('EXEC_REPORT');
                    navigate('print');
                    addToast(
                      `통합 보안·법규 보고서 스냅샷 ${res.issued.docNo}이 발행되었습니다.`
                    );
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
              />
            )}

            {activeTab === 'compliance' && (
              <ComplianceView
                workspace={workspace}
                isAdmin={isAdmin}
                onCreateItem={async (payload) => {
                  try {
                    const res = await createComplianceItem(payload);
                    setWorkspace(res.workspace);
                    addToast(`법규 의무 [${res.item.id}]가 등록되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onUpdateItem={async (id, payload) => {
                  try {
                    const res = await updateComplianceItem(id, payload);
                    setWorkspace(res.workspace);
                    addToast(`법규 준수 상태 [${id}]가 저장되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onAiReviewItem={(complianceId, scenarioNote) =>
                  aiReviewComplianceItem(complianceId, scenarioNote)
                }
                onEscalateToOps={async (prefillTitle, prefillBody) => {
                  try {
                    const res = await createOpsReport({
                      title: prefillTitle,
                      category: '침해·이상징후',
                      stage: '관찰중',
                      severity: '상',
                      rawInput: prefillBody,
                      cleanedSummary: prefillBody,
                      observationNote: '법정 신고 골든타임(24h/72h) 추적 시작',
                      mappedLaws: [
                        '정보통신망법 제48조의3(24h 신고)',
                        '개인정보보호법 제34조(72h 신고)',
                      ],
                    });
                    setWorkspace(res.workspace);
                    navigate('ops');
                    addToast(
                      `긴급 사고 추적이 운영현황 센터(${res.report.id})에 등록되었습니다.`,
                      'warning'
                    );
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
              />
            )}

            {activeTab === 'assets' && (
              <AssetsView
                workspace={workspace}
                onOpenNewAsset={() => setAssetModalOpen(true)}
                onAssignOwner={async (assetId, ownerId) => {
                  try {
                    const res = await updateAsset(assetId, { ownerId });
                    setWorkspace(res.workspace);
                    addToast(`${assetId} 책임자가 할당되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onChangeAssetStatus={async (assetId, status: AssetStatus) => {
                  try {
                    const res = await updateAsset(assetId, { status });
                    setWorkspace(res.workspace);
                    addToast(`${assetId} 상태가 '${status}'(으)로 변경되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onExportAssetsCsv={handleExportAssetsCsv}
                onNavigateShadowIt={() => navigate('shadowit')}
              />
            )}

            {activeTab === 'shadowit' && (
              <ShadowItView
                workspace={workspace}
                onCreateShadowIt={async (payload) => {
                  try {
                    const res = await createShadowIt(payload);
                    setWorkspace(res.workspace);
                    addToast(`섀도우 IT ${res.item.id} (${res.item.appName})가 등록되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onActionShadowIt={async (id, action) => {
                  try {
                    const res = await actionShadowIt(id, action);
                    setWorkspace(res.workspace);
                    addToast(
                      action === 'PROMOTE'
                        ? `${id}가 공식 정보자산(${res.item.linkedAssetId})으로 편입되었습니다.`
                        : action === 'BLOCK'
                          ? `${id} 서비스가 차단·회수 완료되었습니다.`
                          : `${id} 상태가 '검토중'으로 전환되었습니다.`
                    );
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onNavigateAssets={() => navigate('assets')}
              />
            )}

            {activeTab === 'offboarding' && (
              <OffboardingView
                workspace={workspace}
                isAdmin={isAdmin}
                onManageTemplates={() => openChecklistAdmin('OFFBOARDING')}
                onOpenNewOffboarding={() => {
                  setDefaultOffboardingMemberId(null);
                  setOffboardingModalOpen(true);
                }}
                onOpenDrawer={(id) => setDrawerOffboardingId(id)}
              />
            )}

            {activeTab === 'vuln' && (
              <VulnView
                workspace={workspace}
                isAdmin={isAdmin}
                onManageRules={() => openChecklistAdmin('RULES')}
                onCreateVuln={async (payload: {
                  domain: VulnDomain;
                  assetId: string;
                  title: string;
                  guide: string;
                  severity: CiaGrade;
                }) => {
                  try {
                    const res = await createVulnerability(payload);
                    setWorkspace(res.workspace);
                    addToast(`취약점 점검항목 ${res.vulnerability.id}이 추가되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onUpdateVuln={async (vulnId, payload) => {
                  try {
                    const res = await updateVulnerability(vulnId, payload);
                    setWorkspace(res.workspace);
                    addToast(`${vulnId} 점검항목이 수정되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onDeleteVuln={async (vulnId) => {
                  try {
                    const res = await deleteVulnerability(vulnId);
                    setWorkspace(res.workspace);
                    addToast(`${vulnId} 점검항목이 삭제되었습니다.`, 'info');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onUpdateStatus={async (vulnId, status: VulnStatus, extra) => {
                  try {
                    const res = await updateVulnerabilityStatus(vulnId, {
                      status,
                      ...extra,
                    });
                    setWorkspace(res.workspace);
                    const scoreMsg =
                      res.prevScore !== null &&
                      res.nextScore !== null &&
                      res.prevScore !== res.nextScore
                        ? ` (위험도 ${res.prevScore}점 → ${res.nextScore}점)`
                        : '';
                    addToast(`${vulnId} 상태가 '${status}'(으)로 변경되었습니다.${scoreMsg}`);
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onRunScan={async (assetId) => {
                  try {
                    const res = await runAssetScan(assetId);
                    setWorkspace(res.workspace);
                    if (res.clean) {
                      addToast(
                        `${assetId} 활성 규칙 ${res.checkedRulesCount}개 점검 완료: 신규 취약점이 없습니다.`,
                        'success'
                      );
                    } else if (res.detected) {
                      addToast(
                        `${assetId} 스캔 완료: 신규 취약점 ${res.detected.id} 탐지 (${res.detected.severity})`,
                        'warning'
                      );
                    }
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
              />
            )}

            {activeTab === 'risk' && (
              <RiskView
                workspace={workspace}
                onUpdateRiskConfig={async (payload) => {
                  try {
                    const res = await updateRiskConfig(payload);
                    setWorkspace(res.workspace);
                    addToast('A5 위험 산식 및 DoA 기준이 저장되었습니다.');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onUpdateTreatment={async (
                  assetId,
                  payload: {
                    treatment?: RiskTreatmentStrategy;
                    mappedControl?: string;
                    threat?: 1 | 2 | 3;
                  }
                ) => {
                  try {
                    const res = await updateRiskTreatment(assetId, payload);
                    setWorkspace(res.workspace);
                    addToast(`${assetId} 위험처리 계획이 저장되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onPrintRiskReport={() => {
                  setActivePrintDoc('RISK');
                  navigate('print');
                }}
              />
            )}

            {activeTab === 'soa' && (
              <SoaView
                workspace={workspace}
                isAdmin={isAdmin}
                onCreateControl={async (payload) => {
                  try {
                    const res = await createSoaControl(payload);
                    setWorkspace(res.workspace);
                    addToast(`통제항목 ${res.control.code}가 추가되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onUpdateControl={async (
                  code,
                  payload: {
                    status?: SoaStatus;
                    evidence?: string;
                    domain?: string;
                    title?: string;
                    applicable?: '적용' | '미적용';
                    statement?: string;
                  }
                ) => {
                  try {
                    const res = await updateSoaControl(code, payload);
                    setWorkspace(res.workspace);
                    addToast(`통제항목 ${code} 정보가 업데이트되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onDeleteControl={async (code) => {
                  try {
                    const res = await deleteSoaControl(code);
                    setWorkspace(res.workspace);
                    addToast(`통제항목 ${code}가 삭제되었습니다.`, 'info');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onPrintSoa={() => {
                  setActivePrintDoc('SOA');
                  navigate('print');
                }}
              />
            )}

            {activeTab === 'selfcheck' && (
              <SelfCheckView
                workspace={workspace}
                isAdmin={isAdmin}
                onManageChecklist={() => openChecklistAdmin('SELFCHECK')}
                onUpdateQuestion={async (id, payload) => {
                  try {
                    const res = await updateSelfCheckQuestion(id, payload);
                    setWorkspace(res.workspace);
                    addToast(`자가진단 항목 ${id}이 수정되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onDeleteQuestion={async (id) => {
                  try {
                    const res = await deleteSelfCheckQuestion(id);
                    setWorkspace(res.workspace);
                    addToast(`자가진단 항목 ${id}이 삭제되었습니다.`, 'info');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onAnswer={async (questionId, answer: SelfCheckAnswer) => {
                  try {
                    const res = await updateSelfCheckAnswer(questionId, answer);
                    setWorkspace(res.workspace);
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onReset={async () => {
                  try {
                    const res = await resetSelfCheckAnswers();
                    setWorkspace(res.workspace);
                    addToast('자가진단 응답이 초기화되었습니다.', 'info');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onApplyToSoa={async () => {
                  try {
                    const res = await applySelfCheckToSoa();
                    setWorkspace(res.workspace);
                    addToast(
                      res.updatedCodes.length > 0
                        ? `자가진단 결과가 SoA ${res.updatedCodes.length}개 항목에 반영되었습니다.`
                        : '현재 SoA 통제항목이 이미 자가진단 결과와 일치합니다.'
                    );
                    navigate('soa');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
              />
            )}

            {activeTab === 'checklistAdmin' && (
              <ChecklistAdminView
                workspace={workspace}
                currentMember={currentMember}
                initialTab={adminCatalogTab}
                onCreateScanRule={async (payload) => {
                  try {
                    const res = await createScanRule(payload);
                    setWorkspace(res.workspace);
                    addToast(`점검 스크립트 규칙 ${res.rule.id}이 등록되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onUpdateScanRule={async (id, payload) => {
                  try {
                    const res = await updateScanRule(id, payload);
                    setWorkspace(res.workspace);
                    addToast(`점검 스크립트 규칙 ${id}이 업데이트되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onDeleteScanRule={async (id) => {
                  try {
                    const res = await deleteScanRule(id);
                    setWorkspace(res.workspace);
                    addToast(`점검 스크립트 규칙 ${id}이 삭제되었습니다.`, 'info');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onCreateSelfCheck={async (payload) => {
                  try {
                    const res = await createSelfCheckQuestion(payload);
                    setWorkspace(res.workspace);
                    addToast(`자가진단 항목 ${res.question.id}이 추가되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onUpdateSelfCheck={async (id, payload) => {
                  try {
                    const res = await updateSelfCheckQuestion(id, payload);
                    setWorkspace(res.workspace);
                    addToast(`자가진단 항목 ${id}이 수정되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onDeleteSelfCheck={async (id) => {
                  try {
                    const res = await deleteSelfCheckQuestion(id);
                    setWorkspace(res.workspace);
                    addToast(`자가진단 항목 ${id}이 삭제되었습니다.`, 'info');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onCreateTemplate={async (payload) => {
                  try {
                    const res = await createOffboardingTemplate(payload);
                    setWorkspace(res.workspace);
                    addToast(`퇴직 기본 체크리스트 ${res.template.id}이 추가되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onUpdateTemplate={async (id, payload) => {
                  try {
                    const res = await updateOffboardingTemplate(id, payload);
                    setWorkspace(res.workspace);
                    addToast(`퇴직 기본 체크리스트 ${id}이 업데이트되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onDeleteTemplate={async (id) => {
                  try {
                    const res = await deleteOffboardingTemplate(id);
                    setWorkspace(res.workspace);
                    addToast(`퇴직 기본 체크리스트 ${id}이 삭제되었습니다.`, 'info');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onCreateSoa={async (payload) => {
                  try {
                    const res = await createSoaControl(payload);
                    setWorkspace(res.workspace);
                    addToast(`통제항목 ${res.control.code}가 추가되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onUpdateSoa={async (code, payload) => {
                  try {
                    const res = await updateSoaControl(code, payload);
                    setWorkspace(res.workspace);
                    addToast(`통제항목 ${code} 정보가 수정되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onDeleteSoa={async (code) => {
                  try {
                    const res = await deleteSoaControl(code);
                    setWorkspace(res.workspace);
                    addToast(`통제항목 ${code}가 삭제되었습니다.`, 'info');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
              />
            )}

            {activeTab === 'stats' && (
              <PeriodStatsView
                workspace={workspace}
                onSavePeriodTarget={async (periodId, payload) => {
                  try {
                    const res = await updatePeriodStats(periodId, payload);
                    setWorkspace(res.workspace);
                    addToast(
                      res.record.closed
                        ? `${res.record.label} 보안 결산이 확정 저장되었습니다.`
                        : `${res.record.label} 목표·검토 의견이 저장되었습니다.`
                    );
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
              />
            )}

            {activeTab === 'print' && (
              <PrintView
                workspace={workspace}
                activeDoc={activePrintDoc}
                onSelectDoc={setActivePrintDoc}
                onIssueDocument={async (docType) => {
                  try {
                    const res = await issueDocument(docType);
                    setWorkspace(res.workspace);
                    addToast(
                      `문서 스냅샷 ${res.issued.docNo}이 발행되어 불변 저장되었습니다.`
                    );
                    return res.issued;
                  } catch (err) {
                    handleActionError(err);
                    return null;
                  }
                }}
              />
            )}

            {activeTab === 'audit' && (
              <AuditLogView
                workspace={workspace}
                onVerifyChain={async () => {
                  try {
                    const verification = await verifyAuditLogs();
                    setWorkspace((prev) =>
                      prev ? { ...prev, auditVerification: verification } : prev
                    );
                    addToast(
                      verification.ok
                        ? `감사 로그 ${verification.totalRows}건 SHA-256 체인 무결성이 검증되었습니다.`
                        : `체인 불일치 감지 (seq ${verification.brokenAt})`,
                      verification.ok ? 'success' : 'error'
                    );
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onCopyHash={(hash) => {
                  void navigator.clipboard?.writeText(hash);
                  addToast('전체 SHA-256 해시가 클립보드에 복사되었습니다.', 'info');
                }}
                onExportAuditJson={handleExportAuditJson}
              />
            )}

            {activeTab === 'members' && (
              <MembersView
                workspace={workspace}
                currentMemberId={currentMember.id}
                onAddMember={async (payload: {
                  name: string;
                  email: string;
                  dept: string;
                  roleTitle: string;
                  rbacRole: RbacRole;
                }) => {
                  try {
                    const res = await createMember(payload);
                    setWorkspace(res.workspace);
                    addToast(`신규 임직원 ${res.member.name}님이 등록되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onUpdateMember={handleUpdateMember}
                onDeleteMember={handleDeleteMember}
                onSwitchOperator={handleSwitchOperator}
                onStartOffboarding={(memberId) => {
                  setDefaultOffboardingMemberId(memberId);
                  setOffboardingModalOpen(true);
                }}
              />
            )}

            {activeTab === 'partners' && isOperatorWorkspace && (
              <PartnerGtmView
                workspace={workspace}
                isAdmin={isAdmin}
                onNavigate={navigate}
                onVerifyCoreSprint={async () => {
                  try {
                    const res = await verifyCoreSprintChecks();
                    setWorkspace(res.workspace);
                    addToast(
                      res.allPassed
                        ? 'A5~A7 MVP 핵심 로직 검증이 모두 통과했습니다.'
                        : 'A5~A7 검증 중 확인이 필요한 항목이 있습니다.',
                      res.allPassed ? 'success' : 'warning'
                    );
                    return res;
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onCreatePartner={async (payload) => {
                  try {
                    const res = await createDesignPartner(payload);
                    setWorkspace(res.workspace);
                    addToast(`설계 파트너 ${res.partner.companyName}가 등록되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onUpdatePartner={async (id, payload) => {
                  try {
                    const res = await updateDesignPartner(id, payload);
                    setWorkspace(res.workspace);
                    addToast(`${res.partner.companyName} 인터뷰·실증 내역이 저장되었습니다.`);
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
                onDeletePartner={async (id) => {
                  try {
                    const res = await deleteDesignPartner(id);
                    setWorkspace(res.workspace);
                    addToast(`설계 파트너 [${id}]가 삭제되었습니다.`, 'info');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onUpdateBusinessPricing={async (payload) => {
                  try {
                    const res = await updateBusinessPricing(payload);
                    setWorkspace(res.workspace);
                    addToast('C5 교정 단가 및 C9 재무표가 업데이트되었습니다.');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onUpdateBusinessFinancials={async (payload) => {
                  try {
                    const res = await updateBusinessFinancials(payload);
                    setWorkspace(res.workspace);
                    addToast('C9 고객 구성·비용·이탈률 가정이 저장되었습니다.');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onCalibrateFromPartners={async (sourceNote) => {
                  try {
                    const res = await calibrateBusinessFromPartners(sourceNote);
                    setWorkspace(res.workspace);
                    addToast('설계 파트너 WTP 평균으로 C5 요금제 및 C9 재무표를 자동 교정했습니다.');
                  } catch (err) {
                    handleActionError(err);
                  }
                }}
                onAiPartnerCalibration={async () => {
                  try {
                    return await aiPartnerCalibration();
                  } catch (err) {
                    handleActionError(err);
                    throw err;
                  }
                }}
              />
            )}
          </div>
        </main>
      </div>

      {/* Offboarding Slide-over Drawer */}
      <OffboardingDrawer
        workspace={workspace}
        offboardingId={drawerOffboardingId}
        isAdmin={isAdmin}
        onClose={() => setDrawerOffboardingId(null)}
        onToggleTask={async (offId, taskId, completed) => {
          try {
            const res = await toggleOffboardingTask(offId, taskId, completed);
            setWorkspace(res.workspace);
            addToast('체크리스트 및 연동 자산 상태가 동기화되었습니다.');
          } catch (err) {
            handleActionError(err);
          }
        }}
        onAddTask={async (offId, payload: { title: string; type: TaskType }) => {
          try {
            const res = await addOffboardingTask(offId, payload);
            setWorkspace(res.workspace);
            addToast('퇴직 체크리스트 항목이 추가되었습니다.');
          } catch (err) {
            handleActionError(err);
          }
        }}
        onUpdateTask={async (offId, taskId, payload) => {
          try {
            const res = await updateOffboardingTaskItem(offId, taskId, payload);
            setWorkspace(res.workspace);
            addToast('퇴직 체크리스트 항목이 수정되었습니다.');
          } catch (err) {
            handleActionError(err);
          }
        }}
        onDeleteTask={async (offId, taskId) => {
          try {
            const res = await deleteOffboardingTaskItem(offId, taskId);
            setWorkspace(res.workspace);
            addToast('퇴직 체크리스트 항목이 삭제되었습니다.', 'info');
          } catch (err) {
            handleActionError(err);
          }
        }}
        onApprove={async (offId) => {
          try {
            const res = await approveOffboarding(offId);
            setWorkspace(res.workspace);
            addToast('최종 퇴직 보안 승인이 완료되었습니다.');
          } catch (err) {
            if (err instanceof ApiError && err.workspace) {
              setWorkspace(err.workspace);
            }
            handleActionError(err);
          }
        }}
        onPrintOffboarding={() => {
          setDrawerOffboardingId(null);
          setActivePrintDoc('OFFBOARDING');
          navigate('print');
        }}
      />

      {/* Modals */}
      <NewOffboardingModal
        open={offboardingModalOpen}
        workspace={workspace}
        defaultMemberId={defaultOffboardingMemberId}
        onClose={() => {
          setOffboardingModalOpen(false);
          setDefaultOffboardingMemberId(null);
        }}
        onSubmit={async (memberId, resignationDate) => {
          try {
            const res = await createOffboarding({ memberId, resignationDate });
            setWorkspace(res.workspace);
            addToast('퇴직 등록 및 보유 자산·섀도우 IT 자동 연동이 완료되었습니다.');
            setDrawerOffboardingId(res.offboarding.id);
          } catch (err) {
            handleActionError(err);
            throw err;
          }
        }}
      />

      <NewAssetModal
        open={assetModalOpen}
        workspace={workspace}
        onClose={() => setAssetModalOpen(false)}
        onSubmit={async (payload: {
          category: AssetCategory;
          cia: CiaGrade;
          name: string;
          serial: string;
          location: string;
          ownerId: string | null;
        }) => {
          try {
            const res = await createAsset(payload);
            setWorkspace(res.workspace);
            addToast(`신규 정보자산 ${res.asset.id}이 등록되었습니다.`);
          } catch (err) {
            handleActionError(err);
            throw err;
          }
        }}
      />

      <TenantSettingsModal
        open={tenantModalOpen}
        workspace={workspace}
        onClose={() => setTenantModalOpen(false)}
        onSubmit={async (payload) => {
          try {
            const res = await updateTenantSettings(payload);
            setWorkspace(res.workspace);
            addToast('조직 및 보안 정책 설정이 저장되었습니다.');
          } catch (err) {
            handleActionError(err);
            throw err;
          }
        }}
      />

      <AiCopilotDrawer
        open={copilotOpen}
        workspace={workspace}
        onClose={() => setCopilotOpen(false)}
        onNavigate={navigate}
        onAskCopilot={askAiCopilot}
      />

      {/* Toast Stack */}
      <div className="no-print fixed bottom-5 right-5 z-50 flex flex-col gap-2 pointer-events-none max-w-sm">
        {toasts.map((t) => {
          const toneStyle =
            t.tone === 'error'
              ? 'bg-rose-950 text-rose-100 border-rose-500/60'
              : t.tone === 'warning'
                ? 'bg-amber-950 text-amber-100 border-amber-500/60'
                : t.tone === 'info'
                  ? 'bg-navy-soft text-white border-brand/60'
                  : 'bg-navy text-white border-emerald-500/60';
          return (
            <div
              key={t.id}
              className={`pointer-events-auto px-4 py-3 rounded-xl border shadow-xl text-xs font-medium flex items-center justify-between gap-3 ${toneStyle}`}
            >
              <span>{t.message}</span>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                className="opacity-70 hover:opacity-100 shrink-0"
                aria-label="알림 닫기"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
