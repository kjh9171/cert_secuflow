// 메일 발송 모듈: Resend HTTP API(RESEND_API_KEY + MAIL_FROM)가 설정된 경우에만 발송한다.
// 미설정/실패 시 false를 반환해 호출자가 관리자 수동 안내로 폴백할 수 있게 한다.
const RESEND_ENDPOINT = 'https://api.resend.com/emails';

export function isMailerConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.MAIL_FROM);
}

export async function sendPasswordResetEmail(
  to: string,
  token: string
): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY ?? '';
  const from = process.env.MAIL_FROM ?? '';
  if (!apiKey || !from) return false;
  const appUrl = (process.env.APP_URL ?? '').replace(/\/$/, '');
  try {
    const res = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: '[SecuFlow] 비밀번호 재설정 코드',
        text:
          '비밀번호 재설정 요청이 접수되었습니다.\n\n' +
          `재설정 코드: ${token}\n\n` +
          'SecuFlow 로그인 화면 → 비밀번호 재설정 → "재설정 코드가 있습니다"에서 코드와 새 비밀번호를 입력하세요.\n' +
          '요청하지 않으셨다면 이 메일을 무시하셔도 됩니다. 코드는 1시간 동안 유효합니다.' +
          (appUrl ? `\n\n${appUrl}` : ''),
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      console.warn(`[SecuFlow] 재설정 메일 발송 실패 (HTTP ${res.status})`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[SecuFlow] 재설정 메일 발송 실패:', err instanceof Error ? err.message : err);
    return false;
  }
}
