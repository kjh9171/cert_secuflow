-- Organization ↔ SecuFlow 워크스페이스(JSON 테넌트) 1:1 매핑.
-- 인증 멤버가 활성 테넌트와 다른 조직에 속해 데이터에 접근하는 것을 차단하기 위한 키.
ALTER TABLE "Organization" ADD COLUMN "tenantId" TEXT;

CREATE UNIQUE INDEX "Organization_tenantId_key" ON "Organization"("tenantId");
