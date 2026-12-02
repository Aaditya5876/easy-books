-- AlterEnum
ALTER TYPE "CreditNoteStatus" ADD VALUE 'CANCELLED';

-- AlterTable
ALTER TABLE "credit_notes" ADD COLUMN     "items" JSONB,
ADD COLUMN     "refundAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "refundMethod" TEXT,
ADD COLUMN     "vatAmount" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "debit_notes" ADD COLUMN     "items" JSONB,
ADD COLUMN     "refundAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "refundMethod" TEXT,
ADD COLUMN     "vatAmount" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "returnedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "returnedVat" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "sales_orders" ADD COLUMN     "returnedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "returnedVat" DECIMAL(14,2) NOT NULL DEFAULT 0;
