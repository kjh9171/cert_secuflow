// 인증 화면(로그인·회원가입)의 폼 상태와 제출 로직을 App에서 분리한 훅.
// 워크스페이스·세션 멤버·오류 표시는 App이 소유하므로 콜백으로만 연결한다.
import { useCallback, useState } from 'react';
import { ApiError, fetchWorkspace, loginWithPassword, setAuthToken, signup } from '../lib/api';
import { formatAuthError } from '../lib/authError';
import type { Member, WorkspaceSnapshot } from '../shared/types';

export interface UseAuthFormOptions {
  // 인증 성공 시 세션 멤버를 화면에 반영한다(강제 비밀번호 변경 모달 포함).
  applySessionMember: (member: Member) => void;
  // 워크스페이스 스냅샷(또는 실패 시 null)을 반영한다.
  setWorkspace: (workspace: WorkspaceSnapshot | null) => void;
  // 인증 화면 오류 문구를 반영한다.
  setLoadError: (message: string | null) => void;
}

export function useAuthForm({
  applySessionMember,
  setWorkspace,
  setLoadError,
}: UseAuthFormOptions) {
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  // 단일 화면 인증: 로그인·회원가입 모두 한 폼에서 제출한다.
  const [showPassword, setShowPassword] = useState(false);
  // Caps Lock 경고: 비밀번호 오입력의 가장 흔한 원인을 즉시 알려 준다.
  const [capsLock, setCapsLock] = useState(false);
  // 회원가입 고급 항목(부서·최초 관리자 등록 코드) 펼침 여부
  const [signupAdvancedOpen, setSignupAdvancedOpen] = useState(false);
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupDept, setSignupDept] = useState('');
  const [signupBootstrapToken, setSignupBootstrapToken] = useState('');
  const [signingUp, setSigningUp] = useState(false);

  // 로그인/회원가입 탭 전환: 이전 모드의 입력·오류를 섞지 않는다.
  const switchMode = useCallback(
    (mode: 'login' | 'signup') => {
      setAuthMode(mode);
      setLoadError(null);
      setLoginPassword('');
      setShowPassword(false);
      setCapsLock(false);
      setSignupAdvancedOpen(false);
    },
    [setLoadError]
  );

  // 로그아웃 등 세션 종료 후 인증 폼을 초기 상태로 되돌린다.
  const resetAuthForm = useCallback(() => {
    setAuthMode('login');
    setLoginPassword('');
    setShowPassword(false);
    setCapsLock(false);
    setSignupAdvancedOpen(false);
    setLoadError(null);
  }, [setLoadError]);

  // 자동 로그인 없이 이메일+비밀번호로만 세션을 시작한다
  const handleLogin = useCallback(
    async (e: React.FormEvent) => {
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
        // 401·429·403 등 원인별로 다음 조치가 다르므로 코드를 해석해 안내한다.
        setLoadError(formatAuthError(err, '로그인에 실패했습니다.'));
      } finally {
        setLoggingIn(false);
      }
    },
    [loginEmail, loginPassword, applySessionMember, setWorkspace, setLoadError]
  );

  // 실제 회원가입: 이메일+비밀번호(+이름/부서/등록 코드)로 계정을 만들고 즉시 로그인한다
  const handleSignup = useCallback(
    async (e: React.FormEvent) => {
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
        if (accountCreated) {
          setAuthMode('login');
          setLoginEmail(signupEmail.trim().toLowerCase());
          setLoginPassword(signupPassword);
          setLoadError('계정은 생성되었습니다. 워크스페이스 초기화에 실패했으므로 같은 이메일과 비밀번호로 로그인해 주세요. 다시 회원가입하지 마세요.');
        } else {
          // 등록 코드가 필요한 상황이면 숨겨 둔 고급 항목을 자동으로 펼쳐 입력 위치를 보여 준다.
          if (err instanceof ApiError && err.code === 'OWNER_BOOTSTRAP_REQUIRED') setSignupAdvancedOpen(true);
          setLoadError(formatAuthError(err, '회원가입에 실패했습니다.'));
        }
      } finally {
        setSigningUp(false);
      }
    },
    [signupName, signupEmail, signupPassword, signupDept, signupBootstrapToken, applySessionMember, setWorkspace, setLoadError]
  );

  // 인증 폼 제출 라우터: 단일 화면 폼이므로 필수값만 검증한 뒤 API로 넘긴다.
  const handleAuthSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      setLoadError(null);
      if (authMode === 'login') {
        if (!loginEmail.trim() || !loginPassword) {
          setLoadError('업무용 이메일과 비밀번호를 입력해 주세요.');
          return;
        }
        void handleLogin(e);
        return;
      }
      if (!signupName.trim() || !signupEmail.trim()) {
        setLoadError('이름과 업무용 이메일을 입력해 주세요.');
        return;
      }
      if (signupPassword.length < 12) {
        setLoadError('비밀번호는 12자 이상이어야 합니다.');
        return;
      }
      void handleSignup(e);
    },
    [authMode, loginEmail, loginPassword, signupName, signupEmail, signupPassword, handleLogin, handleSignup, setLoadError]
  );

  return {
    authMode,
    switchMode,
    loginEmail,
    setLoginEmail,
    loginPassword,
    setLoginPassword,
    loggingIn,
    showPassword,
    setShowPassword,
    capsLock,
    setCapsLock,
    signupName,
    setSignupName,
    signupEmail,
    setSignupEmail,
    signupPassword,
    setSignupPassword,
    signupDept,
    setSignupDept,
    signupBootstrapToken,
    setSignupBootstrapToken,
    signupAdvancedOpen,
    setSignupAdvancedOpen,
    signingUp,
    handleAuthSubmit,
    resetAuthForm,
  };
}
