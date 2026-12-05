// Prisma 데이터 접근 진입점: DATABASE_URL이 설정되어 있으면 Prisma(Client)를,
// 그렇지 않으면 기존 인메모리 저장소(store.ts)를 사용해 개발/테스트를 유지한다.
import { PrismaClient } from '@prisma/client';

let prismaClient: PrismaClient | null = null;

function getPrismaClient(): PrismaClient {
  if (!prismaClient) {
    prismaClient = new PrismaClient();
  }
  return prismaClient;
}

export function isPrismaEnabled(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export { getPrismaClient };
export default getPrismaClient;
