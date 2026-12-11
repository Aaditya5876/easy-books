-- AlterTable
ALTER TABLE "quotations" ADD COLUMN     "salesOrderId" TEXT;

-- CreateIndex
CREATE INDEX "quotations_salesOrderId_idx" ON "quotations"("salesOrderId");

