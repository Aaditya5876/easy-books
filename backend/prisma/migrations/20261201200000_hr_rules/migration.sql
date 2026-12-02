-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "lastWorkingDate" TIMESTAMP(3),
ADD COLUMN     "ssfEnrolled" BOOLEAN;

-- AlterTable
ALTER TABLE "payrolls" ADD COLUMN     "bankAccountId" TEXT,
ADD COLUMN     "bonusAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "monthDays" INTEGER,
ADD COLUMN     "payableDays" INTEGER,
ADD COLUMN     "paymentMethod" TEXT;

-- AddForeignKey
ALTER TABLE "payrolls" ADD CONSTRAINT "payrolls_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "bank_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Bonuses already paid were one month's basic salary.
UPDATE "payrolls" SET "bonusAmount" = "basicSalary" WHERE "isDashainBonus" = true;
