import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { createApiApp } from '../server.ts';
import { flushDatabaseSync } from '../server/store.ts';

// Vercel 런타임에서는 VERCEL=1이 자동 설정되어 store.ts가 /tmp를 데이터 경로로 사용한다.
let appPromise: ReturnType<typeof createApiApp> | null = null;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!appPromise) {
    appPromise = createApiApp();
  }
  const app = await appPromise;

  return new Promise<void>((resolve, reject) => {
    app(
      req as unknown as ExpressRequest,
      res as unknown as ExpressResponse,
      async (err?: unknown) => {
        try {
          // Express 응답 완료 후 KV 쓰기를 마쳐 서버리스 종료 전에 데이터를 커밋한다
          await flushDatabaseSync();
        } catch (syncErr) {
          reject(syncErr);
          return;
        }
        if (err) reject(err);
        else resolve();
      }
    );
  });
}
