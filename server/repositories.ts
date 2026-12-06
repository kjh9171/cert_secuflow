// Prisma 기반 인증/멤버 리포지토리: DATABASE_URL이 설정된 경우 실DB(PostgreSQL)를 사용한다.
// 기존 in-memory 저장소(store.ts)는 isPrismaEnabled()가 false일 때(로컬/테스트) 폴백으로 사용한다.
import { createHash, randomBytes } from 'node:crypto';
import { getPrismaClient, isPrismaEnabled } from './prismaClient.ts';
import { verifyPassword, hashPassword } from './auth.ts';
import { OrgMemberRole, PlanTier, Prisma } from '@prisma/client';
import type { DesignPartner } from '../src/shared/types.ts';

// 운영사 CRM(설계 파트너)은 특정 고객 테넌트가 아니라 플랫폼 공통 데이터다.
const PLATFORM_TENANT = 'platform';
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

// Prisma의 id 컬럼은 @db.Uuid다. JSON 저장소의 레거시 id(MEM-01 등)를 그대로 넘기면
// Prisma가 예외를 던지므로, UUID 형식일 때만 Prisma를 조회한다(아니면 호출자가 JSON 폴백).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

// 앱 RbacRole ↔ Prisma OrgMemberRole 변환.
// 레거시 값(SECURITY_MANAGER/DEPT_HEAD/MEMBER)은 읽을 때 앱 역할로 정규화한다.
const ORG_ROLE_TO_RBAC: Record<string, string> = {
  OWNER: 'OWNER',
  SECURITY_ADMIN: 'SECURITY_ADMIN',
  ASSET_OWNER: 'ASSET_OWNER',
  VIEWER: 'VIEWER',
  AUDITOR: 'AUDITOR',
  SECURITY_MANAGER: 'SECURITY_ADMIN',
  DEPT_HEAD: 'ASSET_OWNER',
  MEMBER: 'VIEWER',
};

function toOrgMemberRole(rbacRole: string): OrgMemberRole {
  // 앱 5역할은 모두 enum에 존재한다. 알 수 없는 값은 최소 권한(VIEWER)으로 저장한다.
  return (rbacRole in ORG_ROLE_TO_RBAC ? rbacRole : 'VIEWER') as OrgMemberRole;
}

function toRbacRole(orgRole: string): string {
  return ORG_ROLE_TO_RBAC[orgRole] ?? 'VIEWER';
}

export interface AuthMemberRecord {
  id: string;
  email: string;
  name: string;
  dept: string;
  rbacRole: string;
  status: string;
  passwordHash?: string;
  // 서버 측 세션 폐기 카운터 (JWT의 tv 클레임과 비교)
  tokenVersion: number;
  // 임시 비밀번호 상태: 변경 전까지 다른 API 접근을 제한한다.
  mustChangePassword: boolean;
}

function toMemberRecord(
  memberId: string,
  userEmail: string,
  userName: string,
  userPasswordHash: string | null,
  department: string,
  role: string,
  status: string,
  tokenVersion: number,
  mustChangePassword: boolean
): AuthMemberRecord | null {
  if (!memberId) return null;
  return {
    id: memberId,
    email: userEmail,
    name: userName,
    dept: department,
    rbacRole: toRbacRole(role),
    status,
    passwordHash: userPasswordHash ?? undefined,
    tokenVersion,
    mustChangePassword,
  };
}

// 등록된 인증 멤버 수: 최초 계정 부트스트랩 판단에 사용한다.
// tenantId가 주어지면 해당 워크스페이스 소속만 센다(다른 테넌트 계정으로 부트스트랩이 막히지 않게).
export async function countAuthMembers(tenantId?: string): Promise<number> {
  if (!isPrismaEnabled()) return 0;
  return getPrismaClient().orgMember.count({
    where: tenantId ? { organization: { tenantId } } : {},
  });
}

// 이메일로 인증 멤버를 조회한다(사용자 + 조직 멤버 JOIN, 퇴직 멤버 제외).
// tenantId가 주어지면 해당 테넌트 조직에 속한 멤버만 반환한다(교차 테넌트 접근 차단).
export async function findAuthMemberByEmail(
  email: string,
  tenantId?: string
): Promise<AuthMemberRecord | null> {
  if (!isPrismaEnabled()) return null;
  const prisma = getPrismaClient();
  const user = await prisma.user.findFirst({
    where: { email: { equals: email.toLowerCase() } },
    include: {
      orgMembers: {
        where: {
          status: { notIn: ['RETIRED'] },
          ...(tenantId ? { organization: { tenantId } } : {}),
        },
      },
    },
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
    membership.status,
    membership.tokenVersion,
    user.mustChangePassword
  );
}

// 멤버 ID로 인증 멤버를 조회한다(세션 토큰의 주인 식별용).
// tenantId가 주어지면 활성 테넌트 소속 멤버만 반환한다.
export async function findAuthMemberById(
  memberId: string,
  tenantId?: string
): Promise<AuthMemberRecord | null> {
  if (!isPrismaEnabled() || !isUuid(memberId)) return null;
  const prisma = getPrismaClient();
  const membership = await prisma.orgMember.findFirst({
    where: {
      id: memberId,
      status: { notIn: ['RETIRED'] },
      ...(tenantId ? { organization: { tenantId } } : {}),
    },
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
    membership.status,
    membership.tokenVersion,
    membership.user.mustChangePassword
  );
}

// 신규 가입: 활성 테넌트의 조직(Workspace) + 사용자 + 멤버를 생성한다.
// 같은 테넌트의 모든 멤버는 하나의 Organization을 공유한다(가입자마다 조직을 만들지 않는다).
export async function createAuthMember(input: {
  email: string;
  password: string;
  name: string;
  dept: string;
  orgName: string;
  rbacRole: string;
  // 가입자가 속할 SecuFlow 워크스페이스(JSON 테넌트) 식별자
  tenantId: string;
  requireFirstOwner?: boolean;
}): Promise<AuthMemberRecord> {
  if (!isPrismaEnabled()) {
    throw new Error('Prisma 저장소가 비활성화되어 있습니다.');
  }
  const prisma = getPrismaClient();
  const passwordHash = hashPassword(input.password);
  // 조직·사용자·멤버는 하나의 DB 트랜잭션으로 생성한다.
  // 중간 단계가 실패해 고아 조직이나 로그인 불가능한 사용자 레코드가 남는 것을 방지한다.
  return prisma.$transaction(async (tx) => {
    if (input.requireFirstOwner) {
      // 서로 다른 Vercel 인스턴스에서 최초 가입이 동시에 발생해 OWNER가 중복 생성되는 것을 막는다.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(725190061206::bigint)`;
      // 같은 테넌트에 이미 멤버가 있으면 최초 OWNER 주장을 거부한다.
      const existingMembers = await tx.orgMember.count({
        where: { organization: { tenantId: input.tenantId } },
      });
      if (existingMembers > 0) {
        throw new Error('OWNER_BOOTSTRAP_ALREADY_CLAIMED');
      }
    }
    // 활성 테넌트에 매핑된 조직을 재사용하고, 없을 때만 생성한다.
    const organization = await tx.organization.upsert({
      where: { tenantId: input.tenantId },
      create: {
        tenantId: input.tenantId,
        name: input.orgName,
        docPrefix: 'SEC',
        planTier: PlanTier.FREE,
      },
      update: {},
    });
    const user = await tx.user.create({
      data: {
        email: input.email.toLowerCase(),
        passwordHash,
        name: input.name,
        phone: null,
      },
    });
    const member = await tx.orgMember.create({
      data: {
        orgId: organization.id,
        userId: user.id,
        department: input.dept || '일반',
        position: '임직원',
        role: toOrgMemberRole(input.rbacRole),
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
      member.status,
      member.tokenVersion,
      user.mustChangePassword
    );
    if (!record) throw new Error('멤버 생성에 실패했습니다.');
    return record;
  });
}

// 비밀번호 검증: Prisma 멤버 레코드에서 해시를 꺼내 bcrypt/레거시 scrypt 검증에 사용한다.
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

// 로그아웃: 서버 측 세션 폐기 카운터를 원자적으로 증가시킨다.
// Prisma에 없는(메모리 전용) 멤버는 null을 반환하고 메모리 경로가 처리한다.
export async function incrementAuthTokenVersion(memberId: string): Promise<number | null> {
  if (!isPrismaEnabled() || !isUuid(memberId)) return null;
  const prisma = getPrismaClient();
  try {
    const updated = await prisma.orgMember.update({
      where: { id: memberId },
      data: { tokenVersion: { increment: 1 } },
      select: { tokenVersion: true },
    });
    return updated.tokenVersion;
  } catch (err) {
    // 레코드 없음(P2025)은 메모리 전용 계정이므로 폴백하고, 그 외 DB 오류는 호출자가 처리한다.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') return null;
    throw err;
  }
}

// 비밀번호 변경/재설정/관리자 재발급: 해시와 임시 플래그를 갱신하고,
// 필요 시 tokenVersion까지 올려 기존 세션을 즉시 폐기한다.
export async function updateAuthPassword(
  memberId: string,
  passwordHash: string,
  options: { mustChangePassword?: boolean; incrementTokenVersion?: boolean } = {}
): Promise<boolean> {
  if (!isPrismaEnabled() || !isUuid(memberId)) return false;
  const prisma = getPrismaClient();
  const membership = await prisma.orgMember.findUnique({
    where: { id: memberId },
    select: { userId: true },
  });
  if (!membership) return false;
  await prisma.$transaction([
    prisma.user.update({
      where: { id: membership.userId },
      data: {
        passwordHash,
        ...(options.mustChangePassword !== undefined
          ? { mustChangePassword: options.mustChangePassword }
          : {}),
      },
    }),
    ...(options.incrementTokenVersion
      ? [
          prisma.orgMember.update({
            where: { id: memberId },
            data: { tokenVersion: { increment: 1 } },
          }),
        ]
      : []),
  ]);
  return true;
}

// 관리자 일괄 재발급: 해당 테넌트 멤버들의 비밀번호를 한 번에 갱신하고 세션을 폐기한다.
export async function updateAuthPasswordsForMembers(
  memberIds: string[],
  passwordHash: string
): Promise<number> {
  const uuidIds = memberIds.filter(isUuid); // 레거시 JSON id(MEM-01 등)는 Prisma UUID가 아니다
  if (!isPrismaEnabled() || uuidIds.length === 0) return 0;
  const prisma = getPrismaClient();
  const memberships = await prisma.orgMember.findMany({
    where: { id: { in: uuidIds } },
    select: { id: true, userId: true },
  });
  if (memberships.length === 0) return 0;
  const ids = memberships.map((m) => m.id);
  const userIds = memberships.map((m) => m.userId);
  await prisma.$transaction([
    prisma.user.updateMany({
      where: { id: { in: userIds } },
      data: { passwordHash, mustChangePassword: true },
    }),
    prisma.orgMember.updateMany({
      where: { id: { in: ids } },
      data: { tokenVersion: { increment: 1 } },
    }),
  ]);
  return memberships.length;
}

// 비밀번호 재설정 토큰: 원문은 메일로만 전달하고 DB에는 SHA-256 해시만 저장한다.
export async function createPasswordResetToken(email: string): Promise<string> {
  if (!isPrismaEnabled()) throw new Error('Prisma 저장소가 비활성화되어 있습니다.');
  const prisma = getPrismaClient();
  const token = randomBytes(32).toString('hex');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const key = email.toLowerCase();
  await prisma.passwordResetToken.deleteMany({ where: { email: key } }); // 기존 토큰 무효화
  await prisma.passwordResetToken.create({
    data: { tokenHash, email: key, expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS) },
  });
  return token;
}

// 토큰 소비: 1회용 삭제 후 만료 여부를 확인하고 이메일을 반환한다.
export async function consumePasswordResetToken(token: string): Promise<string | null> {
  if (!isPrismaEnabled()) return null;
  const prisma = getPrismaClient();
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const row = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });
  if (!row) return null;
  await prisma.passwordResetToken.delete({ where: { tokenHash } }).catch(() => undefined);
  if (row.expiresAt.getTime() < Date.now()) return null;
  return row.email;
}

// ── 설계 파트너(운영사 CRM) Prisma 경로 ──

export async function listDesignPartners(): Promise<DesignPartner[]> {
  if (!isPrismaEnabled()) return [];
  const prisma = getPrismaClient();
  const rows = await prisma.designPartner.findMany({
    where: { tenantId: PLATFORM_TENANT },
    orderBy: { id: 'asc' },
  });
  return rows.map((row) => ({
    id: row.id,
    companyName: row.companyName,
    segment: row.segment as DesignPartner['segment'],
    headcount: row.headcount,
    contactRole: row.contactRole,
    stage: row.stage as DesignPartner['stage'],
    targetTier: row.targetTier as DesignPartner['targetTier'],
    wtpMonthlyManwon: row.wtpMonthlyManwon,
    baselineTierPriceManwon: row.baselineTierPriceManwon,
    offboardingCasesTested: row.offboardingCasesTested,
    approvalBlocksTriggered: row.approvalBlocksTriggered,
    preventedLeakRisks: row.preventedLeakRisks,
    avgTimeSavedHours: row.avgTimeSavedHours,
    valueValidationScore: row.valueValidationScore as DesignPartner['valueValidationScore'],
    interviewSummary: row.interviewSummary,
    keyObjectionOrRequest: row.keyObjectionOrRequest,
    lastInterviewAt: row.lastInterviewAt,
  }));
}

export async function upsertDesignPartner(partner: DesignPartner): Promise<void> {
  if (!isPrismaEnabled()) return;
  const prisma = getPrismaClient();
  const data = {
    tenantId: PLATFORM_TENANT,
    companyName: partner.companyName,
    segment: partner.segment,
    headcount: partner.headcount,
    contactRole: partner.contactRole,
    stage: partner.stage,
    targetTier: partner.targetTier,
    wtpMonthlyManwon: partner.wtpMonthlyManwon,
    baselineTierPriceManwon: partner.baselineTierPriceManwon,
    offboardingCasesTested: partner.offboardingCasesTested,
    approvalBlocksTriggered: partner.approvalBlocksTriggered,
    preventedLeakRisks: partner.preventedLeakRisks,
    avgTimeSavedHours: partner.avgTimeSavedHours,
    valueValidationScore: partner.valueValidationScore,
    interviewSummary: partner.interviewSummary,
    keyObjectionOrRequest: partner.keyObjectionOrRequest,
    lastInterviewAt: partner.lastInterviewAt,
  };
  await prisma.designPartner.upsert({
    where: { id: partner.id },
    create: { id: partner.id, ...data },
    update: data,
  });
}

export async function deleteDesignPartner(partnerId: string): Promise<void> {
  if (!isPrismaEnabled()) return;
  const prisma = getPrismaClient();
  await prisma.designPartner.deleteMany({ where: { id: partnerId, tenantId: PLATFORM_TENANT } });
}
