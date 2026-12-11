-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "customsBankAccountId" TEXT;

-- AlterTable
ALTER TABLE "tax_deposits" ADD COLUMN     "bankAccountId" TEXT;

