import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { createApiApp } from '../server.ts';
import { getActiveDatabase, reloadState } from '../server/store.ts';

// Express 앱은 한 인스턴스에서 한 번만 생성한다
let appPromise: ReturnType<typeof createApiApp> | null = null;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!appPromise) {
    appPromise = createApiApp();
  }
  const app = await appPromise;

  // 요청마다 최신 상태를 다시 읽어 낡은 메모리 상태로 덮어쓰지 않게 한다
  const database = getActiveDatabase();
  if (database) await reloadState(database);

  return new Promise<void>((resolve, reject) => {
    app(
      req as unknown as ExpressRequest,
      res as unknown as ExpressResponse,
      (err?: unknown) => {
        if (err) reject(err);
        else resolve();
      }
    );
  });
}
