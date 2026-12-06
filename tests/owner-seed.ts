// 테스트용 OWNER 시드: 이용자 가입으로는 OWNER를 만들 수 없으므로
// 서버 모듈 로드 전에 워크스페이스 상태 파일에 관리자 계정을 직접 기록한다.
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from '../server/auth.ts';

export interface SeededOwner {
  email: string;
  password: string;
}

export function seedOwner(
  tmpDataDir: string,
  options: { email?: string; password?: string; name?: string; dept?: string } = {}
): SeededOwner {
  const email = options.email ?? 'owner@secuflow.test';
  const password = options.password ?? 'OwnerFlow!2026';
  const dept = options.dept ?? '보안팀';
  const member = {
    id: 'MEM-OWNER-TEST',
    name: options.name ?? '테스트 관리자',
    email,
    dept,
    roleTitle: '대표',
    rbacRole: 'OWNER',
    status: '재직중',
    passwordHash: hashPassword(password),
    tokenVersion: 0,
  };
  const dbFile = path.join(tmpDataDir, 'secuflow-db.json');
  fs.mkdirSync(tmpDataDir, { recursive: true });
  // 기존 상태 파일이 있으면 members만 덮어쓰고 나머지(부서·자산 등)는 유지한다.
  let existing: Record<string, unknown> = {};
  try {
    existing = JSON.parse(fs.readFileSync(dbFile, 'utf8')) as Record<string, unknown>;
  } catch {
    existing = {};
  }
  fs.writeFileSync(dbFile, JSON.stringify({ ...existing, members: [member] }, null, 2), 'utf8');
  return { email, password };
}
