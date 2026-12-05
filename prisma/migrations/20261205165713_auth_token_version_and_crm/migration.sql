-- AlterTable
ALTER TABLE "OrgMember" ADD COLUMN     "tokenVersion" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "PasswordResetToken" (
    "tokenHash" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("tokenHash")
);

-- CreateTable
CREATE TABLE "DesignPartner" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "companyName" TEXT NOT NULL,
    "segment" TEXT NOT NULL,
    "headcount" INTEGER NOT NULL,
    "contactRole" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "targetTier" TEXT NOT NULL,
    "wtpMonthlyManwon" INTEGER NOT NULL,
    "baselineTierPriceManwon" INTEGER NOT NULL,
    "offboardingCasesTested" INTEGER NOT NULL,
    "approvalBlocksTriggered" INTEGER NOT NULL,
    "preventedLeakRisks" INTEGER NOT NULL,
    "avgTimeSavedHours" DOUBLE PRECISION NOT NULL,
    "valueValidationScore" INTEGER NOT NULL,
    "interviewSummary" TEXT NOT NULL,
    "keyObjectionOrRequest" TEXT NOT NULL,
    "lastInterviewAt" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DesignPartner_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PasswordResetToken_email_idx" ON "PasswordResetToken"("email");

-- CreateIndex
CREATE INDEX "PasswordResetToken_expiresAt_idx" ON "PasswordResetToken"("expiresAt");

-- CreateIndex
CREATE INDEX "DesignPartner_tenantId_idx" ON "DesignPartner"("tenantId");
