// 세션 서명 키 모듈: 키가 없으면 기동을 거부(fail-closed)해 위조 토큰을 막음

// 환경변수에서 서명 키를 읽어 검증한 뒤 반환
export function loadSessionSecret(): string {
  // 키를 한 곳에서만 읽어 다른 모듈이 process.env를 직접 참조하지 않게 함
  const secret = process.env.SESSION_SECRET ?? '';
  // 공개 저장소에 노출된 과거 데모/예시 키를 금지 목록으로 둠
  const banned = [
    'secuflow-vercel-demo-secret-set-SESSION_SECRET-in-production',
    'change-me-to-a-long-random-string',
  ];
  // 32자 미만은 추측 가능성이 높아 기동 자체를 거부함
  if (secret.length < 32) {
    throw new Error(
      'SESSION_SECRET이 없거나 32자 미만입니다. 생성 예: openssl rand -hex 32'
    );
  }
  // 과거에 공개된 값이면 위조 위험이 있으므로 거부함
  if (banned.includes(secret)) {
    throw new Error('SESSION_SECRET에 공개된 데모 값이 사용 중입니다. 새 값으로 교체하세요.');
  }
  // 검증된 키만 반환해 서버가 안전한 키로 동작하게 함
  return secret;
}
