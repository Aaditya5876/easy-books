-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'BANK_GUARANTEE_EXPIRING';

-- AlterTable
ALTER TABLE "bank_guarantees" ADD COLUMN     "bankAccountId" TEXT,
ADD COLUMN     "claimedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "commission" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "direction" TEXT NOT NULL DEFAULT 'GIVEN',
ADD COLUMN     "kind" TEXT,
ADD COLUMN     "marginAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "reminderStage" TEXT;

-- AddForeignKey
ALTER TABLE "bank_guarantees" ADD CONSTRAINT "bank_guarantees_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "bank_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- A guarantee is a promise, not money: the old "contingent" pair posted for
-- every bank guarantee comes out of the books (both legs are on these two
-- accounts only, so the books stay balanced). Margin and commission are now
-- posted as real money when a guarantee is recorded.
DELETE FROM "ledger_entries" WHERE "referenceType" = 'BANK_GUARANTEE';
UPDATE "ledger_accounts" SET "currentBalance" = 0
WHERE "accountName" IN ('Bank Guarantee — Contingent Asset', 'Bank Guarantee — Contingent Liability');
DELETE FROM "ledger_accounts" a
WHERE a."accountName" IN ('Bank Guarantee — Contingent Asset', 'Bank Guarantee — Contingent Liability')
  AND NOT EXISTS (SELECT 1 FROM "ledger_entries" e WHERE e."accountId" = a.id)
  AND NOT EXISTS (SELECT 1 FROM "transactions" t WHERE t."debitAccountId" = a.id OR t."creditAccountId" = a.id OR t."partyAccountId" = a.id);
