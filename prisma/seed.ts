// SecuFlow 시드 스크립트: 최초 실행 시 데모 조직·OWNER·자산을 초기화한다.
// 사용: npx prisma db seed (package.json "prisma" 섹션과 연결)
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const organization = await prisma.organization.create({
    data: {
      name: 'SecuFlow Demo',
      docPrefix: 'SFL',
      planTier: 'FREE',
    },
  });

  const user = await prisma.user.create({
    data: {
      email: 'owner@secuflow.demo',
      passwordHash: '$scrypt$placeholder-owner@secuflow.demo',
      name: '시큐플로우 관리자',
      phone: '+82 10-0000-0000',
    },
  });

  const ownerMember = await prisma.orgMember.create({
    data: {
      orgId: organization.id,
      userId: user.id,
      department: '보안팀',
      position: '보안책임자',
      role: 'OWNER',
      status: 'ACTIVE',
    },
  });

  const asset = await prisma.asset.create({
    data: {
      orgId: organization.id,
      assetCode: 'SFL-0001',
      category: 'HARDWARE',
      name: '보안 관리 노트북',
      specModel: 'ThinkPad X1 Carbon',
      serialNumber: 'SFL-DEMO-0001',
      location: '서울 오피스',
      ownerMemberId: ownerMember.id,
      ciaConfidentiality: 3,
      ciaIntegrity: 2,
      ciaAvailability: 2,
      ciaGrade: 'HIGH',
      status: 'IN_USE',
    },
  });

  console.log(`Seeded organization ${organization.id} with demo owner and asset ${asset.assetCode}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
