// 텔레그램 알림 헬퍼: 관리자 전용 채널로 보안 이벤트(비밀번호 재설정·계정 조회 요청)를 발송한다.
// 토큰/채팅 ID가 설정되지 않으면 로그만 남기고 조용히 실패(노오프)한다. 요청 처리는 항상 완료된다.

/** 텔레그램 발송이 설정된 상태인지 확인(관리자 판단용) */
export function telegramConfigured(): boolean {
  const token = process.env.TELEGRAM_BOT_TOKEN ?? '';
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID ?? '';
  return token.length > 0 && chatId.length > 0;
}

/**
 * 텔레그램 sendMessage API로 관리자에게 알림을 발송한다.
 * 미설정 또는 통신 실패 시 false를 반환하지만 예외는 던지지 않는다(루트 처리는 계속되어야 하므로).
 * 토큰은 URL 경로에만 포함되며 응답 본문/로그에 노출하지 않는다(P0: 민감정보 로그 금지).
 */
export async function sendTelegramAlert(text: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN ?? '';
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID ?? '';

  if (token.length === 0 || chatId.length === 0) {
    console.warn(
      '[SecuFlow][Telegram] 알림 미발송: TELEGRAM_BOT_TOKEN 또는 TELEGRAM_ADMIN_CHAT_ID가 설정되어 있지 않습니다.'
    );
    return false;
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });

    if (!res.ok) {
      console.error(`[SecuFlow][Telegram] 발송 실패: HTTP ${res.status}`);
      return false;
    }

    const data = (await res.json()) as { ok?: boolean; description?: string };
    if (!data.ok) {
      console.error(`[SecuFlow][Telegram] 발송 실패: ${data.description ?? '알 수 없는 오류'}`);
      return false;
    }

    console.log('[SecuFlow][Telegram] 알림 발송 완료');
    return true;
  } catch (err) {
    console.error('[SecuFlow][Telegram] 발송 중 오류:', err instanceof Error ? err.message : err);
    return false;
  }
}
