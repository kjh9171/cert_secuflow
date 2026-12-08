// HTTP 응답 공통 헬퍼: 여러 라우터가 같은 오류 포맷을 공유한다.
import type { Response } from 'express';

// 권한 부족 응답: 필요한 권한 설명을 함께 남겨 운영자가 원인을 알 수 있게 한다.
export function sendForbidden(res: Response, requiredDescription: string): void {
  res.status(403).json({
    code: 'FORBIDDEN',
    message: `현재 권한에서는 수행할 수 없는 작업입니다 (${requiredDescription}).`,
  });
}
