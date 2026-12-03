// server/notify.ts — SecuFlow 알림 모듈 (웹훅 전송 + 사람이 읽는 한국어 알림 문구 생성)
// ⚠️ 새 파일입니다. 기존 server.ts / server/store.ts / src/App.tsx / src/lib/api.ts 는 수정하지 않습니다.
//
// ─────────────────────────────────────────────────────────────────────────────
// 1. 웹훅 전송: 환경변수 ALERT_WEBHOOK_URL 로 JSON 알림을 POST 한다.
// ─────────────────────────────────────────────────────────────────────────────

// 웹훅으로 전송할 알림 payload 타입 (제목/본문/심각도/선택적 링크)
export interface WebhookNotificationPayload { // 알림 payload 정의 시작
  title: string; // 알림 제목
  message: string; // 알림 본문(사람이 읽는 한글 문구)
  severity: string; // 심각도(상/중/하 또는 critical/warning/info 등)
  link?: string; // 선택적 상세 링크(대시보드 특정 화면 등)
} // WebhookNotificationPayload 정의 종료

// 웹훅 전송 결과 타입: 성공 여부와 HTTP 상태코드/오류 메시지를 담는다.
export interface WebhookNotificationResult { // 전송 결과 정의 시작
  ok: boolean; // 전송 성공 여부
  status?: number; // 응답 HTTP 상태코드(응답을 받은 경우)
  error?: string; // 실패 사유(응답을 받지 못한 경우 등)
} // WebhookNotificationResult 정의 종료

// 설정된 웹훅 URL로 알림을 보낸다. 실패해도 절대 예외를 던지지 않고 결과 객체를 반환한다.
export async function sendWebhookNotification( // 알림 전송 함수 선언
  payload: WebhookNotificationPayload // 전송할 알림 내용
): Promise<WebhookNotificationResult> { // 항상 결과 객체를 반환함을 보장
  const url = process.env.ALERT_WEBHOOK_URL ?? ''; // 웹훅 URL 읽기(미설정이면 빈 문자열)
  if (!url) { // URL이 설정되지 않은 경우
    return { ok: false, error: 'ALERT_WEBHOOK_URL not configured' }; // 설정 누락을 실패로 반환(throw 금지)
  } // URL 미설정 분기 종료
  try { // 네트워크/직렬화 오류를 모두 흡수하기 위한 보호 구간
    const response = await fetch(url, { // 5초 제한으로 웹훅 호출
      method: 'POST', // 웹훅 수신자는 POST 방식만 사용
      headers: { 'Content-Type': 'application/json' }, // JSON 본문임을 수신자에게 명시
      body: JSON.stringify(payload), // 알림 payload를 JSON 문자열로 직렬화
      signal: AbortSignal.timeout(5000), // 5초를 넘기면 자동 중단(느린 수신자 차단)
    }); // fetch 호출 종료
    if (!response.ok) { // HTTP 2xx가 아닌 응답은 실패로 간주
      const message = `webhook responded with HTTP ${response.status}`; // 상태코드가 포함된 실패 사유
      console.warn('[SecuFlow] 웹훅 전송 실패:', message); // 운영 로그에 경고 남김
      return { ok: false, status: response.status, error: message }; // 상태코드와 함께 실패 반환
    } // 비정상 응답 분기 종료
    return { ok: true, status: response.status }; // 정상 전송 결과 반환
  } catch (err) { // 타임아웃/DNS/네트워크/JSON 오류 등 모든 예외 포착
    const message = err instanceof Error ? err.message : String(err); // 오류 메시지를 문자열로 정규화
    console.warn('[SecuFlow] 웹훅 전송 중 예외 발생:', message); // 예외 내용을 경고 로그에 기록
    return { ok: false, error: message }; // 예외를 던지지 않고 실패 결과 반환
  } // 예외 처리 구간 종료
} // sendWebhookNotification 종료

// ─────────────────────────────────────────────────────────────────────────────
// 2. 한글 알림 문구 생성: 대시보드 팝오버와 웹훅 본문에서 함께 사용한다.
// ─────────────────────────────────────────────────────────────────────────────

// 퇴직 절차 알림: 이름, 미완료 조치 건수, 기한을 사람이 읽는 한글 문장으로 만든다.
export function formatOffboardingAlert( // 퇴직 알림 문구 생성 함수 선언
  memberName: string, // 퇴직 절차가 진행 중인 임직원 이름
  remaining: number, // 아직 완료되지 않은 조치 건수
  dueDate: string // 퇴직일 또는 조치 기한(YYYY-MM-DD 등)
): string { // 완성된 한글 알림 문구 반환
  const safeRemaining = Number.isFinite(remaining) ? Math.max(0, Math.floor(remaining)) : 0; // 비정상 건수는 0으로 보정
  return `[퇴직 절차 알림] ${memberName}님의 미완료 조치가 ${safeRemaining}건입니다. 기한은 ${dueDate}이며, 계정 회수·자산 반납·인수인계 완료 여부를 즉시 확인해 주세요.`; // 담당자가 바로 행동할 수 있는 문구
} // formatOffboardingAlert 종료

// 위험 알림: 자산 ID, 위험 점수, DoA(위험 수용한계)를 한글로 설명한다.
export function formatRiskAlert( // 위험 알림 문구 생성 함수 선언
  assetId: string, // 위험이 계산된 자산 식별자
  score: number, // 산출된 위험 점수
  doa: number // 조직이 설정한 위험 수용한계(DoA) 점수
): string { // 완성된 한글 알림 문구 반환
  const overLimit = Number.isFinite(score) && Number.isFinite(doa) && score > doa; // 수용한계 초과 여부 판정
  if (overLimit) { // 위험 점수가 수용한계를 넘은 경우
    return `[보안 위험 알림] 자산 ${assetId}의 위험 점수가 ${score}점으로 수용한계 ${doa}점을 초과했습니다. 즉시 위험감소 조치를 적용하고 승인 검토를 요청해 주세요.`; // 긴급 조치 안내 문구
  } // 수용한계 초과 분기 종료
  return `[보안 위험 현황] 자산 ${assetId}의 위험 점수는 ${score}점이며 수용한계 ${doa}점 이내입니다. 정기 점검에서 추이를 확인해 주세요.`; // 허용 범위 안내 문구
} // formatRiskAlert 종료
