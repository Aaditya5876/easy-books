-- 180-day input VAT rule (VAT Act s.17(9), Finance Ordinance 2083) and credit terms.

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'VAT_CREDIT';

-- AlterTable
ALTER TABLE "clients" ADD COLUMN "creditDays" INTEGER,
ADD COLUMN "creditAgreementDate" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "vendors" ADD COLUMN "creditDays" INTEGER,
ADD COLUMN "creditAgreementDate" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN "vatCreditDeadline" TIMESTAMP(3),
ADD COLUMN "vatCreditReversedAt" TIMESTAMP(3),
ADD COLUMN "vatCreditReversedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN "vatCreditReminder" TEXT;

-- AlterTable
ALTER TABLE "credit_notes" ADD COLUMN "vatRetained" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "debit_notes" ADD COLUMN "vatRetained" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "purchase_orders_companyId_vatCreditDeadline_idx" ON "purchase_orders"("companyId", "vatCreditDeadline");
