// Prisma 인증/CRM 리포지토리 통합 테스트.
// 기본 실행에서는 건너뛰고, 로컬/CI PostgreSQL이 준비된 경우에만 실행한다.
//   TEST_DATABASE_URL='postgresql://user@localhost:5432/secuflow_test' npm test
import test from 'node:test';
import assert from 'node:assert/strict';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';

test(
  'Prisma 인증 경로: 비밀번호·세션버전·재설정 토큰·일괄 발급',
  { skip: !TEST_DATABASE_URL && 'TEST_DATABASE_URL 미설정' },
  async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    const repos = await import('../server/repositories.ts');
    const { hashPassword, verifyPassword } = await import('../server/auth.ts');
    const { getPrismaClient } = await import('../server/prismaClient.ts');

    const email = `verify-${Date.now()}@example.com`;
    const tenantId = `tenant-verify-${Date.now()}`;
    const otherTenantId = `${tenantId}-other`;
    const created = await repos.createAuthMember({
      email,
      password: 'VerifyFlow!2026',
      name: '검증 사용자',
      dept: '보안팀',
      orgName: '검증 조직',
      rbacRole: 'OWNER',
      tenantId,
    });
    try {
      assert.equal(created.tokenVersion, 0);
      assert.equal(created.mustChangePassword, false);

      const byEmail = await repos.findAuthMemberByEmail(email, tenantId);
      assert.ok(byEmail);
      assert.equal(verifyPassword('VerifyFlow!2026', byEmail!.passwordHash), true);

      // 테넌트 격리: 다른 워크스페이스로 조회하면 계정이 보이지 않아야 한다.
      assert.equal(await repos.findAuthMemberByEmail(email, otherTenantId), null);
      assert.equal(await repos.findAuthMemberById(created.id, otherTenantId), null);

      // 레거시 JSON 저장소 id(MEM-01 등)는 UUID가 아니므로 예외 없이 null이어야 한다.
      assert.equal(await repos.findAuthMemberById('MEM-01'), null);
      assert.equal(await repos.incrementAuthTokenVersion('MEM-01'), null);
      assert.equal(await repos.updateAuthPassword('MEM-01', hashPassword('x')), false);
      assert.equal(await repos.updateAuthPasswordsForMembers(['MEM-01'], hashPassword('x')), 0);
      assert.equal(await repos.countAuthMembers(tenantId), 1);
      assert.equal(await repos.countAuthMembers(otherTenantId), 0);

      // 같은 테넌트의 두 번째 가입자는 새 Organization을 만들지 않고 기존 조직을 공유한다.
      const secondEmail = `verify-second-${Date.now()}@example.com`;
      const second = await repos.createAuthMember({
        email: secondEmail,
        password: 'VerifyFlow!2026',
        name: '두번째 사용자',
        dept: '영업팀',
        orgName: '검증 조직',
        rbacRole: 'VIEWER',
        tenantId,
      });
      const prismaForOrg = getPrismaClient();
      assert.equal(await prismaForOrg.organization.count({ where: { tenantId } }), 1);
      await prismaForOrg.orgMember.delete({ where: { id: second.id } });
      await prismaForOrg.user.delete({ where: { email: secondEmail } });

      const newHash = hashPassword('ChangedFlow!2026');
      assert.equal(
        await repos.updateAuthPassword(created.id, newHash, {
          mustChangePassword: true,
          incrementTokenVersion: true,
        }),
        true
      );
      const afterUpdate = await repos.findAuthMemberById(created.id);
      assert.equal(afterUpdate!.tokenVersion, 1);
      assert.equal(afterUpdate!.mustChangePassword, true);
      assert.equal(verifyPassword('ChangedFlow!2026', afterUpdate!.passwordHash), true);

      assert.equal(await repos.incrementAuthTokenVersion(created.id), 2);

      const resetToken = await repos.createPasswordResetToken(email);
      assert.equal(await repos.consumePasswordResetToken(resetToken), email);
      assert.equal(await repos.consumePasswordResetToken(resetToken), null); // 1회용

      assert.equal(
        await repos.updateAuthPasswordsForMembers([created.id], hashPassword('BulkFlow!2026')),
        1
      );
      const afterBulk = await repos.findAuthMemberById(created.id);
      assert.equal(afterBulk!.tokenVersion, 3);
      assert.equal(verifyPassword('BulkFlow!2026', afterBulk!.passwordHash), true);

      const partner = {
        id: `PRT-VERIFY-${Date.now()}`,
        companyName: '검증 파트너',
        segment: 'IT·SaaS (30~100명)' as const,
        headcount: 42,
        contactRole: 'CISO',
        stage: '파일럿진행' as const,
        targetTier: 'growth' as const,
        wtpMonthlyManwon: 35,
        baselineTierPriceManwon: 45,
        offboardingCasesTested: 2,
        approvalBlocksTriggered: 3,
        preventedLeakRisks: 1,
        avgTimeSavedHours: 4.5,
        valueValidationScore: 4 as const,
        interviewSummary: '검증 인터뷰',
        keyObjectionOrRequest: 'SSO 요구',
        lastInterviewAt: '2026-12-05',
      };
      await repos.upsertDesignPartner(partner);
      assert.equal((await repos.listDesignPartners()).some((p) => p.id === partner.id), true);
      await repos.upsertDesignPartner({ ...partner, stage: '가치검증완료' });
      assert.equal(
        (await repos.listDesignPartners()).find((p) => p.id === partner.id)?.stage,
        '가치검증완료'
      );
      await repos.deleteDesignPartner(partner.id);
      assert.equal((await repos.listDesignPartners()).some((p) => p.id === partner.id), false);
    } finally {
      // 테스트 데이터 정리
      const prisma = getPrismaClient();
      const membership = await prisma.orgMember.findUnique({ where: { id: created.id } });
      await prisma.passwordResetToken.deleteMany({ where: { email } });
      if (membership) {
        await prisma.orgMember.delete({ where: { id: membership.id } });
        await prisma.user.delete({ where: { id: membership.userId } });
        await prisma.organization.delete({ where: { id: membership.orgId } });
      }
    }
  }
);

test(
  'Prisma 플랫폼 관리자 저장소: 생성·조회·수정·세션폐기·삭제',
  { skip: !TEST_DATABASE_URL && 'TEST_DATABASE_URL 미설정' },
  async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    const admins = await import('../server/platform-admins.ts');
    const { verifyPassword } = await import('../server/auth.ts');

    const email = `platform-${Date.now()}@example.com`;
    const created = await admins.createPlatformAdmin({
      email,
      name: '검증 관리자',
      password: 'Platform!2026',
      role: 'ADMIN',
    });
    try {
      assert.equal(created.role, 'ADMIN');
      assert.equal(created.tokenVersion, 0);
      assert.equal('passwordHash' in admins.toPublicPlatformAdmin(created), false);

      const found = await admins.findPlatformAdminByEmail(email);
      assert.ok(found);
      assert.equal(verifyPassword('Platform!2026', found!.passwordHash), true);

      // 상태 변경 + 비밀번호 재설정 시 세션 버전이 올라간다.
      const updated = await admins.updatePlatformAdmin(created.id, {
        status: 'DISABLED',
        password: 'Changed!2026',
      });
      assert.equal(updated!.status, 'DISABLED');
      assert.equal(updated!.tokenVersion, 1);
      assert.equal(updated!.mustChangePassword, true);
      assert.equal(verifyPassword('Changed!2026', updated!.passwordHash), true);

      assert.equal(await admins.incrementPlatformAdminTokenVersion(created.id), 2);
      await admins.recordPlatformAdminLogin(created.id);
      const afterLogin = await admins.findPlatformAdminById(created.id);
      assert.ok(afterLogin!.lastLoginAt);
    } finally {
      await admins.deletePlatformAdmin(created.id);
    }
    assert.equal(await admins.findPlatformAdminByEmail(email), null);
  }
);
