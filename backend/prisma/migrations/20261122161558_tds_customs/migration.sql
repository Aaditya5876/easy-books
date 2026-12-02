-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "tdsAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "customsDeclarationNumber" TEXT,
ADD COLUMN     "customsDuty" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "customsPaymentMethod" TEXT,
ADD COLUMN     "customsVat" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tdsAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tdsRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tdsWithheld" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "sales_orders" ADD COLUMN     "tdsAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tdsRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tdsWithheld" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "tax_deposits" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "paymentMethod" TEXT NOT NULL,
    "reference" TEXT,
    "dateAd" TIMESTAMP(3) NOT NULL,
    "dateBs" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tax_deposits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tax_deposits_companyId_dateBs_idx" ON "tax_deposits"("companyId", "dateBs");

-- AddForeignKey
ALTER TABLE "tax_deposits" ADD CONSTRAINT "tax_deposits_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
