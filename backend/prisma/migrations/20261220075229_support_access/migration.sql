-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SUPPORT_ACCESS';

-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "supportSessionId" TEXT;

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "supportAccess" TEXT NOT NULL DEFAULT 'OFF',
ADD COLUMN     "supportAccessUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "support_sessions" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT,
    "userName" TEXT NOT NULL,
    "userEmail" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "support_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_access_changes" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "byUserId" TEXT,
    "byName" TEXT NOT NULL,
    "access" TEXT NOT NULL,
    "until" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_access_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "support_sessions_companyId_startedAt_idx" ON "support_sessions"("companyId", "startedAt");

-- CreateIndex
CREATE INDEX "support_sessions_userId_companyId_idx" ON "support_sessions"("userId", "companyId");

-- CreateIndex
CREATE INDEX "support_access_changes_companyId_createdAt_idx" ON "support_access_changes"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_supportSessionId_idx" ON "audit_logs"("supportSessionId");

-- AddForeignKey
ALTER TABLE "support_sessions" ADD CONSTRAINT "support_sessions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_sessions" ADD CONSTRAINT "support_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_access_changes" ADD CONSTRAINT "support_access_changes_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
