// 인증 모듈: 비밀번호 해시/검증과 로그인 시도 제한을 한 곳에서 처리
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { neon } from '@neondatabase/serverless';
import type { Member } from '../src/shared/types.ts';

const DATABASE_URL = process.env.DATABASE_URL ?? '';
// OWASP 권장 수준의 bcrypt work factor. 값이 높을수록 무차별 대입 비용이 커진다.
const BCRYPT_ROUNDS = 12;
let sql: ReturnType<typeof neon> | null = null;
const memoryAttempts = new Map<string, { failures: number; windowStart: number }>();
const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;

function getSql() {
  if (!sql) sql = neon(DATABASE_URL);
  return sql;
}

// bcrypt(salt 내장)로 비밀번호 해시를 만든다.
export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, BCRYPT_ROUNDS);
}

// 레거시(scrypt) 해시 여부: 배포 전 발급된 자격증명은 검증만 허용하고,
// 다음 비밀번호 변경 시 bcrypt로 자연 전환한다.
export function isLegacyPasswordHash(stored: string | undefined): boolean {
  return Boolean(stored?.startsWith('scrypt$'));
}

// 저장된 해시가 없으면 검증하지 않는다(실제 가입·관리자 발급 계정만 허용)
export function verifyPassword(password: string, stored: string | undefined): boolean {
  if (!stored) return false;
  // 신규: bcrypt ($2a$/$2b$/$2y$)
  if (stored.startsWith('$2a$') || stored.startsWith('$2b$') || stored.startsWith('$2y$')) {
    try {
      return bcrypt.compareSync(password, stored);
    } catch {
      return false;
    }
  }
  // 레거시: scrypt (마이그레이션 기간 동안 검증만 지원, 신규 발급은 bcrypt)
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  try {
    const expected = Buffer.from(hash, 'hex');
    const actual = scryptSync(password, salt, expected.length);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

// 응답에 비밀번호 해시가 포함되지 않도록 멤버 공개용 객체를 명시적으로 생성
export function toPublicMember(member: Member): Member {
  const { passwordHash: _passwordHash, ...safe } = member;
  return safe as Member;
}

async function ensureAttemptsTable(): Promise<void> {
  await getSql()`CREATE TABLE IF NOT EXISTS auth_attempts (
    email TEXT PRIMARY KEY,
    failures INT NOT NULL DEFAULT 0,
    window_start BIGINT NOT NULL
  )`;
}

// 로그인 잠금 여부 확인: DB가 없으면 인스턴스 메모리 폴백(로컬 개발용)
export async function isLoginLocked(email: string): Promise<boolean> {
  const key = email.toLowerCase();
  if (!DATABASE_URL) {
    const rec = memoryAttempts.get(key);
    if (!rec) return false;
    if (Date.now() - rec.windowStart > WINDOW_MS) {
      memoryAttempts.delete(key);
      return false;
    }
    return rec.failures >= MAX_FAILURES;
  }
  try {
    await ensureAttemptsTable();
    const rows = (await getSql()`SELECT failures, window_start FROM auth_attempts WHERE email = ${key}`) as Array<{ failures: string | number; window_start: string | number }>;
    if (rows.length === 0) return false;
    if (Date.now() - Number(rows[0].window_start) > WINDOW_MS) return false;
    return Number(rows[0].failures) >= MAX_FAILURES;
  } catch (err) {
    console.warn('[SecuFlow] login rate-limit read failed:', err);
    return false;
  }
}

// 실패 횟수 증가: 15분 창이 지나면 1부터 다시 시작
export async function recordLoginFailure(email: string): Promise<void> {
  const key = email.toLowerCase();
  if (!DATABASE_URL) {
    const rec = memoryAttempts.get(key);
    const now = Date.now();
    if (!rec || now - rec.windowStart > WINDOW_MS) {
      memoryAttempts.set(key, { failures: 1, windowStart: now });
    } else {
      rec.failures += 1;
    }
    return;
  }
  try {
    await ensureAttemptsTable();
    await getSql()`INSERT INTO auth_attempts (email, failures, window_start)
      VALUES (${key}, 1, ${Date.now()})
      ON CONFLICT (email) DO UPDATE SET
        failures = CASE WHEN ${Date.now()} - auth_attempts.window_start > ${WINDOW_MS}
                        THEN 1 ELSE auth_attempts.failures + 1 END,
        window_start = CASE WHEN ${Date.now()} - auth_attempts.window_start > ${WINDOW_MS}
                        THEN ${Date.now()} ELSE auth_attempts.window_start END`;
  } catch (err) {
    console.warn('[SecuFlow] login rate-limit write failed:', err);
  }
}

// 로그인 성공 시 실패 이력 초기화
export async function clearLoginFailures(email: string): Promise<void> {
  const key = email.toLowerCase();
  memoryAttempts.delete(key);
  if (!DATABASE_URL) return;
  try {
    await getSql()`DELETE FROM auth_attempts WHERE email = ${key}`;
  } catch (err) {
    console.warn('[SecuFlow] login rate-limit reset failed:', err);
  }
}

// 비밀번호 재설정 토큰 관리 (메모리 + DB 폴백)
const resetTokens = new Map<string, { email: string; expiresAt: number }>();

async function ensureResetTokensTable(): Promise<void> {
  await getSql()`CREATE TABLE IF NOT EXISTS password_reset_tokens (
    token TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    expires_at BIGINT NOT NULL
  )`;
}

export function generateResetToken(): string {
  return randomBytes(32).toString('hex');
}

export async function storeResetToken(token: string, email: string): Promise<void> {
  const expiresAt = Date.now() + 60 * 60 * 1000; // 1시간 유효
  const key = email.toLowerCase();
  
  // 기존 토큰 무효화
  for (const [t, v] of resetTokens) {
    if (v.email.toLowerCase() === key) resetTokens.delete(t);
  }
  resetTokens.set(token, { email: key, expiresAt });
  
  if (!DATABASE_URL) return;
  try {
    await ensureResetTokensTable();
    await getSql()`DELETE FROM password_reset_tokens WHERE email = ${key}`;
    await getSql()`INSERT INTO password_reset_tokens (token, email, expires_at) VALUES (${token}, ${key}, ${expiresAt})`;
  } catch (err) {
    console.warn('[SecuFlow] reset token store failed:', err);
  }
}

export async function consumeResetToken(token: string): Promise<string | null> {
  const key = token.toLowerCase();
  const mem = resetTokens.get(key);
  if (mem && mem.expiresAt > Date.now()) {
    resetTokens.delete(key);
    return mem.email;
  }
  if (!DATABASE_URL) return null;
  try {
    await ensureResetTokensTable();
    const rows = (await getSql()`SELECT email, expires_at FROM password_reset_tokens WHERE token = ${key}`) as Array<{ email: string; expires_at: number }>;
    if (rows.length === 0) return null;
    if (rows[0].expires_at <= Date.now()) {
      await getSql()`DELETE FROM password_reset_tokens WHERE token = ${key}`;
      return null;
    }
    const email = rows[0].email;
    await getSql()`DELETE FROM password_reset_tokens WHERE token = ${key}`;
    return email;
  } catch (err) {
    console.warn('[SecuFlow] reset token consume failed:', err);
    return null;
  }
}

export async function findMemberByEmail(email: string): Promise<{ id: string; name: string; email: string } | null> {
  // 이 함수는 store.ts에서 db.members를 참조하므로 server.ts에서 구현
  return null; // placeholder
}
