// 플랫폼 관리자 저장소: 이용자(User/OrgMember)와 분리된 운영사 전용 계정을 관리한다.
// DATABASE_URL이 있으면 Prisma(PostgreSQL), 없으면 data/platform-admins.json을 사용한다.
import fs from 'node:fs';
import path from 'node:path';
import { getPrismaClient, isPrismaEnabled } from './prismaClient.ts';
import { hashPassword } from './auth.ts';

export type PlatformAdminRole = 'SUPER_ADMIN' | 'ADMIN';
export type PlatformAdminStatus = 'ACTIVE' | 'DISABLED';

export interface PlatformAdminRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: PlatformAdminRole;
  status: PlatformAdminStatus;
  tokenVersion: number;
  mustChangePassword: boolean;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformAdminPublic {
  id: string;
  email: string;
  name: string;
  role: PlatformAdminRole;
  status: PlatformAdminStatus;
  mustChangePassword: boolean;
  lastLoginAt?: string;
  createdAt: string;
}

export interface PlatformAdminInput {
  email: string;
  name: string;
  password?: string;
  role?: PlatformAdminRole;
  status?: PlatformAdminStatus;
  mustChangePassword?: boolean;
}

const DATA_DIR = process.env.SECUFLOW_DATA_DIR
  ? path.resolve(process.env.SECUFLOW_DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const ADMIN_FILE = path.resolve(DATA_DIR, 'platform-admins.json');

interface AdminFile {
  admins: PlatformAdminRecord[];
}

// 비밀번호 해시는 API 응답에 절대 포함하지 않는다.
export function toPublicPlatformAdmin(record: PlatformAdminRecord): PlatformAdminPublic {
  const { passwordHash: _passwordHash, tokenVersion: _tokenVersion, ...safe } = record;
  return safe;
}

function readFile(): AdminFile {
  try {
    const parsed = JSON.parse(fs.readFileSync(ADMIN_FILE, 'utf8')) as Partial<AdminFile>;
    return { admins: Array.isArray(parsed.admins) ? parsed.admins : [] };
  } catch {
    return { admins: [] };
  }
}

function writeFile(data: AdminFile): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = path.resolve(DATA_DIR, `platform-admins.${process.pid}.tmp.json`);
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, ADMIN_FILE);
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function listPlatformAdmins(): Promise<PlatformAdminRecord[]> {
  if (!isPrismaEnabled()) {
    return readFile().admins.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  const rows = await getPrismaClient().platformAdmin.findMany({ orderBy: { createdAt: 'asc' } });
  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    name: row.name,
    passwordHash: row.passwordHash,
    role: row.role as PlatformAdminRole,
    status: row.status as PlatformAdminStatus,
    tokenVersion: row.tokenVersion,
    mustChangePassword: row.mustChangePassword,
    lastLoginAt: row.lastLoginAt?.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function findPlatformAdminByEmail(email: string): Promise<PlatformAdminRecord | null> {
  const key = normalizeEmail(email);
  if (!isPrismaEnabled()) {
    return readFile().admins.find((a) => a.email.toLowerCase() === key) ?? null;
  }
  const row = await getPrismaClient().platformAdmin.findUnique({ where: { email: key } });
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    passwordHash: row.passwordHash,
    role: row.role as PlatformAdminRole,
    status: row.status as PlatformAdminStatus,
    tokenVersion: row.tokenVersion,
    mustChangePassword: row.mustChangePassword,
    lastLoginAt: row.lastLoginAt?.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function findPlatformAdminById(id: string): Promise<PlatformAdminRecord | null> {
  if (!isPrismaEnabled()) {
    return readFile().admins.find((a) => a.id === id) ?? null;
  }
  const row = await getPrismaClient().platformAdmin.findUnique({ where: { id } });
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    passwordHash: row.passwordHash,
    role: row.role as PlatformAdminRole,
    status: row.status as PlatformAdminStatus,
    tokenVersion: row.tokenVersion,
    mustChangePassword: row.mustChangePassword,
    lastLoginAt: row.lastLoginAt?.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function countPlatformAdmins(): Promise<number> {
  if (!isPrismaEnabled()) return readFile().admins.length;
  return getPrismaClient().platformAdmin.count();
}

export async function createPlatformAdmin(input: Required<Pick<PlatformAdminInput, 'email' | 'name' | 'password'>> & {
  role?: PlatformAdminRole;
  mustChangePassword?: boolean;
}): Promise<PlatformAdminRecord> {
  const email = normalizeEmail(input.email);
  if (await findPlatformAdminByEmail(email)) {
    throw new Error('DUPLICATE_EMAIL');
  }
  const now = new Date().toISOString();
  const role = input.role ?? 'ADMIN';
  if (!isPrismaEnabled()) {
    const data = readFile();
    const record: PlatformAdminRecord = {
      id: `PADM-${String(data.admins.length + 1).padStart(3, '0')}-${Date.now().toString(36)}`,
      email,
      name: input.name.trim(),
      passwordHash: hashPassword(input.password),
      role,
      status: 'ACTIVE',
      tokenVersion: 0,
      mustChangePassword: input.mustChangePassword ?? false,
      createdAt: now,
      updatedAt: now,
    };
    data.admins.push(record);
    writeFile(data);
    return record;
  }
  const row = await getPrismaClient().platformAdmin.create({
    data: {
      email,
      name: input.name.trim(),
      passwordHash: hashPassword(input.password),
      role,
      mustChangePassword: input.mustChangePassword ?? false,
    },
  });
  return (await findPlatformAdminById(row.id))!;
}

export async function updatePlatformAdmin(
  id: string,
  patch: Partial<PlatformAdminInput>
): Promise<PlatformAdminRecord | null> {
  const current = await findPlatformAdminById(id);
  if (!current) return null;
  const email = patch.email ? normalizeEmail(patch.email) : current.email;
  if (email !== current.email) {
    const existing = await findPlatformAdminByEmail(email);
    if (existing && existing.id !== id) throw new Error('DUPLICATE_EMAIL');
  }
  const passwordHash = patch.password ? hashPassword(patch.password) : current.passwordHash;
  const mustChangePassword = patch.password
    ? (patch.mustChangePassword ?? true)
    : (patch.mustChangePassword ?? current.mustChangePassword);
  const name = patch.name?.trim() ? patch.name.trim() : current.name;
  const role = patch.role ?? current.role;
  const status = patch.status ?? current.status;

  if (!isPrismaEnabled()) {
    const data = readFile();
    const target = data.admins.find((a) => a.id === id);
    if (!target) return null;
    Object.assign(target, {
      email,
      name,
      role,
      status,
      passwordHash,
      mustChangePassword,
      // 비밀번호 변경 시 기존 관리자 세션을 폐기한다.
      ...(patch.password ? { tokenVersion: target.tokenVersion + 1 } : {}),
      updatedAt: new Date().toISOString(),
    });
    writeFile(data);
    return target;
  }
  await getPrismaClient().platformAdmin.update({
    where: { id },
    data: {
      email,
      name,
      role,
      status,
      passwordHash,
      mustChangePassword,
      ...(patch.password ? { tokenVersion: { increment: 1 } } : {}),
    },
  });
  return findPlatformAdminById(id);
}

export async function deletePlatformAdmin(id: string): Promise<boolean> {
  if (!isPrismaEnabled()) {
    const data = readFile();
    const before = data.admins.length;
    data.admins = data.admins.filter((a) => a.id !== id);
    if (data.admins.length === before) return false;
    writeFile(data);
    return true;
  }
  const res = await getPrismaClient().platformAdmin.deleteMany({ where: { id } });
  return res.count > 0;
}

export async function recordPlatformAdminLogin(id: string): Promise<void> {
  const now = new Date();
  if (!isPrismaEnabled()) {
    const data = readFile();
    const target = data.admins.find((a) => a.id === id);
    if (target) {
      target.lastLoginAt = now.toISOString();
      writeFile(data);
    }
    return;
  }
  await getPrismaClient().platformAdmin.update({ where: { id }, data: { lastLoginAt: now } });
}

export async function incrementPlatformAdminTokenVersion(id: string): Promise<number | null> {
  if (!isPrismaEnabled()) {
    const data = readFile();
    const target = data.admins.find((a) => a.id === id);
    if (!target) return null;
    target.tokenVersion += 1;
    writeFile(data);
    return target.tokenVersion;
  }
  const row = await getPrismaClient().platformAdmin.update({
    where: { id },
    data: { tokenVersion: { increment: 1 } },
    select: { tokenVersion: true },
  });
  return row.tokenVersion;
}

// 최초 부트스트랩: 환경변수로 SUPER_ADMIN을 1회 생성한다(이미 관리자가 있으면 건너뜀).
export async function seedPlatformAdminFromEnv(): Promise<void> {
  const email = process.env.PLATFORM_ADMIN_EMAIL?.trim().toLowerCase() ?? '';
  const password = process.env.PLATFORM_ADMIN_PASSWORD ?? '';
  if (!email || password.length < 12) return;
  if ((await countPlatformAdmins()) > 0) return;
  await createPlatformAdmin({
    email,
    name: process.env.PLATFORM_ADMIN_NAME?.trim() || '플랫폼 관리자',
    password,
    role: 'SUPER_ADMIN',
  });
  console.log(`[SecuFlow] 최초 플랫폼 관리자 계정 생성: ${email}`);
}
