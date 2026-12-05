// Prisma 기반 인증/멤버 리포지토리: DATABASE_URL이 설정된 경우 실DB(PostgreSQL)를 사용한다.
// 기존 in-memory 저장소(store.ts)는 isPrismaEnabled()가 false일 때(로컬/테스트) 폴백으로 사용한다.
import { getPrismaClient, isPrismaEnabled } from './prismaClient.ts';
import { verifyPassword, hashPassword } from './auth.ts';
import { OrgMemberRole, PlanTier } from '@prisma/client';

export interface AuthMemberRecord {
  id: string;
  email: string;
  name: string;
  dept: string;
  rbacRole: string;
  status: string;
  passwordHash?: string;
}

function toMemberRecord(
  memberId: string,
  userEmail: string,
  userName: string,
  userPasswordHash: string | null,
  department: string,
  role: string,
  status: string
): AuthMemberRecord | null {
  if (!memberId) return null;
  return {
    id: memberId,
    email: userEmail,
    name: userName,
    dept: department,
    rbacRole: role,
    status,
    passwordHash: userPasswordHash ?? undefined,
  };
}

// 이메일로 인증 멤버를 조회한다(사용자 + 조직 멤버 JOIN, 퇴직 멤버 제외).
export async function findAuthMemberByEmail(email: string): Promise<AuthMemberRecord | null> {
  if (!isPrismaEnabled()) return null;
  const prisma = getPrismaClient();
  const user = await prisma.user.findFirst({
    where: { email: { equals: email.toLowerCase() } },
    include: { orgMembers: { where: { status: { notIn: ['RETIRED'] } } } },
  });
  const membership = user?.orgMembers?.[0];
  if (!user || !membership) return null;
  return toMemberRecord(
    membership.id,
    user.email,
    user.name,
    user.passwordHash,
    membership.department,
    membership.role,
    membership.status
  );
}

// 멤버 ID로 인증 멤버를 조회한다(세션 토큰의 주인 식별용).
export async function findAuthMemberById(memberId: string): Promise<AuthMemberRecord | null> {
  if (!isPrismaEnabled()) return null;
  const prisma = getPrismaClient();
  const membership = await prisma.orgMember.findFirst({
    where: { id: memberId, status: { notIn: ['RETIRED'] } },
    include: { user: true },
  });
  if (!membership) return null;
  return toMemberRecord(
    membership.id,
    membership.user.email,
    membership.user.name,
    membership.user.passwordHash,
    membership.department,
    membership.role,
    membership.status
  );
}

// 신규 가입: 조직(Workspace) + 사용자 + 멤버(OWNER 또는 VIEWER)를 생성한다.
export async function createAuthMember(input: {
  email: string;
  password: string;
  name: string;
  dept: string;
  orgName: string;
  rbacRole: string;
}): Promise<AuthMemberRecord> {
  if (!isPrismaEnabled()) {
    throw new Error('Prisma 저장소가 비활성화되어 있습니다.');
  }
  const prisma = getPrismaClient();
  const organization = await prisma.organization.create({
    data: {
      name: input.orgName,
      docPrefix: 'SEC',
      planTier: PlanTier.FREE,
    },
  });
  const user = await prisma.user.create({
    data: {
      email: input.email,
      passwordHash: hashPassword(input.password),
      name: input.name,
      phone: null,
    },
  });
  const member = await prisma.orgMember.create({
    data: {
      orgId: organization.id,
      userId: user.id,
      department: input.dept || '일반',
      position: '임직원',
      role: input.rbacRole as OrgMemberRole,
      status: 'ACTIVE',
    },
  });
  const record = toMemberRecord(
    member.id,
    user.email,
    user.name,
    user.passwordHash,
    member.department,
    member.role,
    member.status
  );
  if (!record) throw new Error('멤버 생성에 실패했습니다.');
  return record;
}

// 비밀번호 검증: Prisma 멤버 레코드에서 해시를 꺼내 scrypt 검증에 사용한다.
export async function verifyAuthMemberPassword(
  email: string,
  password: string
): Promise<{ ok: boolean; member?: AuthMemberRecord }> {
  const member = await findAuthMemberByEmail(email);
  if (!member?.passwordHash) return { ok: false };
  const ok = verifyPassword(password, member.passwordHash);
  if (!ok) return { ok: false };
  const { passwordHash: _passwordHash, ...safe } = member;
  return { ok: true, member: safe };
}
