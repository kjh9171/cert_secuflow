import { ApiError } from './api';

// 인증 화면에서 보여 줄 오류 문구를 원인(서버 코드)별로 구체화한다.
// 같은 401이라도 잠금·가입 차단·저장 실패는 사용자가 취할 조치가 다르기 때문이다.
export function formatAuthError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'INVALID_CREDENTIALS':
        return '이메일 또는 비밀번호가 올바르지 않습니다. 대소문자와 Caps Lock 상태를 확인해 주세요. 반복 실패 시 15분간 로그인이 잠깁니다.';
      case 'LOGIN_LOCKED':
        return '로그인 실패가 누적되어 일시적으로 잠겼습니다. 15분 후 다시 시도하거나 비밀번호를 재설정하세요.';
      case 'OWNER_BOOTSTRAP_REQUIRED':
        return "최초 워크스페이스 관리자 등록 코드가 필요합니다. '부서 · 최초 관리자 등록 코드' 항목에 운영자가 발급한 코드를 입력해 주세요.";
      case 'SIGNUP_DISABLED':
        return '이 배포에서는 공개 가입이 차단되어 있습니다. 관리자에게 계정 발급을 요청하세요.';
      case 'PASSWORD_CHANGE_REQUIRED':
        return '임시 비밀번호 상태입니다. 로그인 후 새 비밀번호로 변경해야 계속 사용할 수 있습니다.';
      case 'STATE_WRITE_FAILED':
        return '서버 저장소에 일시적인 문제가 있습니다. 잠시 후 다시 시도해 주세요.';
      case 'RATE_LIMITED':
        return '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.';
      default:
        if (err.status >= 500) {
          return '서버 오류가 발생했습니다. 잠시 후 다시 시도하고, 계속되면 관리자에게 문의하세요.';
        }
        return err.message || fallback;
    }
  }
  // fetch 자체가 실패한 경우(서버 다운·네트워크 끊김)는 TypeError로 전달된다.
  if (err instanceof TypeError) {
    return '서버에 연결할 수 없습니다. 네트워크 연결을 확인하고 다시 시도해 주세요.';
  }
  return err instanceof Error && err.message ? err.message : fallback;
}
