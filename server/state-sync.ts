// Neon Postgres 상태 동기화: 버전 기반 낙관적 잠금으로 동시 덮어쓰기를 방지
import { neon } from '@neondatabase/serverless';
import type { PersistedDatabase } from './store.ts';

const DATABASE_URL = process.env.DATABASE_URL ?? '';
if (!DATABASE_URL) {
  throw new Error('DATABASE_URL이 필요합니다. 운영에서 휘발성 저장은 허용하지 않습니다.');
}
const sql = neon(DATABASE_URL);

// 충돌(다른 요청이 먼저 상태를 바꿈)을 구분하기 위한 전용 오류 타입
export class StateConflictError extends Error {
  code = 'STATE_CONFLICT';
  constructor(message = '다른 요청이 상태를 먼저 변경했습니다. 다시 시도해 주세요.') {
    super(message);
  }
}

// 최초 실행 시 시드 상태를 삽입하고 현재 상태/버전을 읽어 반환
export async function initializeState(seed: PersistedDatabase): Promise<{ db: PersistedDatabase; version: number }> {
  // 버전 컬럼이 없는 기존 테이블도 보강되도록 테이블 생성 + 컬럼 추가를 수행
  await sql`CREATE TABLE IF NOT EXISTS secuflow_state (
    id TEXT PRIMARY KEY,
    data JSONB NOT NULL,
    version BIGINT NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`;
  await sql`ALTER TABLE secuflow_state ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1`;
  // 이미 행이 있으면 그대로 두고 없을 때만 시드를 넣음
  await sql`INSERT INTO secuflow_state (id, data, version)
    VALUES ('default', ${JSON.stringify(seed)}::jsonb, 1)
    ON CONFLICT (id) DO NOTHING`;
  const rows = (await sql`SELECT data, version FROM secuflow_state WHERE id = 'default'`) as Array<{ data: unknown; version: string | number }>;
  const raw = rows[0].data;
  // jsonb가 문자열로 올 수도 있어 객체로 정규화해 반환
  return { db: (typeof raw === 'string' ? JSON.parse(raw) : raw) as PersistedDatabase, version: Number(rows[0].version) };
}

// 요청 시작 시 최신 상태와 버전을 읽어 옴(콜드스타트 캐시 의존 제거)
export async function loadLatest(): Promise<{ db: PersistedDatabase; version: number } | null> {
  const rows = (await sql`SELECT data, version FROM secuflow_state WHERE id = 'default'`) as Array<{ data: unknown; version: string | number }>;
  if (rows.length === 0 || !rows[0]) return null;
  const raw = rows[0].data;
  return { db: (typeof raw === 'string' ? JSON.parse(raw) : raw) as PersistedDatabase, version: Number(rows[0].version) };
}

// 읽은 버전과 같을 때만 갱신하고 버전을 1 올림(낙관적 잠금)
export async function saveIfUnchanged(db: PersistedDatabase, expectedVersion: number): Promise<boolean> {
  const res = (await sql`UPDATE secuflow_state
    SET data = ${JSON.stringify(db)}::jsonb, version = version + 1, updated_at = now()
    WHERE id = 'default' AND version = ${expectedVersion}
    RETURNING version`) as Array<{ version: string | number }>;
  return res.length === 1;
}
