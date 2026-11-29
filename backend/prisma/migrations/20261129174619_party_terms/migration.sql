-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "creditLimit" DECIMAL(14,2),
ADD COLUMN     "paymentTerms" TEXT;

-- AlterTable
ALTER TABLE "vendors" ADD COLUMN     "creditLimit" DECIMAL(14,2),
ADD COLUMN     "paymentTerms" TEXT;
