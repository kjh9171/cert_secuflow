import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { createApiApp } from '../server.ts';
import { getActiveDatabase, reloadState } from '../server/store.ts';

// Express 앱은 한 인스턴스에서 한 번만 생성한다
let appPromise: ReturnType<typeof createApiApp> | null = null;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (!appPromise) {
      // 초기화가 실패한 Promise를 모듈 전역에 고정하지 않는다.
      // 일시적인 DB 연결 장애 후 다음 요청에서 재시도할 수 있게 한다.
      appPromise = createApiApp().catch((error) => {
        appPromise = null;
        throw error;
      });
    }
    const app = await appPromise;

    // 요청마다 최신 상태를 다시 읽어 낡은 메모리 상태로 덮어쓰지 않게 한다
    const database = getActiveDatabase();
    if (database) await reloadState(database);

    await new Promise<void>((resolve, reject) => {
      app(
        req as unknown as ExpressRequest,
        res as unknown as ExpressResponse,
        (err?: unknown) => {
          if (err) reject(err);
          else resolve();
        }
      );
    });
  } catch (error) {
    // 내부 연결 문자열·SQL·스택은 응답에 노출하지 않고 서버 로그에만 남긴다.
    console.error('[SecuFlow] API 초기화/요청 처리 실패:', error);
    appPromise = null;
    if (!res.headersSent) {
      res.status(503).json({
        code: 'SERVICE_UNAVAILABLE',
        message: '인증 또는 데이터 서비스에 일시적인 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.',
      });
    }
  }
}
