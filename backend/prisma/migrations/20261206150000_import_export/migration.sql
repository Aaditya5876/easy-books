-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "exchangeRate" DECIMAL(14,4),
ADD COLUMN     "foreignAmount" DECIMAL(14,2),
ADD COLUMN     "forexDiff" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "purchase_order_items" ADD COLUMN     "foreignUnitPrice" DECIMAL(14,4),
ADD COLUMN     "landedUnitCost" DECIMAL(14,2);

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "currency" TEXT,
ADD COLUMN     "exchangeRate" DECIMAL(14,4),
ADD COLUMN     "foreignTotal" DECIMAL(14,2),
ADD COLUMN     "isImport" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "priceTerms" TEXT,
ADD COLUMN     "rateType" TEXT;

-- AlterTable
ALTER TABLE "sales_order_items" ADD COLUMN     "foreignUnitPrice" DECIMAL(14,4);

-- AlterTable
ALTER TABLE "sales_orders" ADD COLUMN     "currency" TEXT,
ADD COLUMN     "exchangeRate" DECIMAL(14,4),
ADD COLUMN     "exportCountry" TEXT,
ADD COLUMN     "exportDeclarationDate" TIMESTAMP(3),
ADD COLUMN     "exportDeclarationNumber" TEXT,
ADD COLUMN     "foreignTotal" DECIMAL(14,2),
ADD COLUMN     "isExport" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "priceTerms" TEXT,
ADD COLUMN     "rateType" TEXT;

-- CreateTable
CREATE TABLE "trade_charges" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "purchaseOrderId" TEXT,
    "salesOrderId" TEXT,
    "kind" TEXT NOT NULL,
    "label" TEXT,
    "amount" DECIMAL(14,2) NOT NULL,
    "paymentMethod" TEXT NOT NULL,
    "bankAccountId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trade_charges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "trade_charges_purchaseOrderId_idx" ON "trade_charges"("purchaseOrderId");

-- CreateIndex
CREATE INDEX "trade_charges_salesOrderId_idx" ON "trade_charges"("salesOrderId");

-- AddForeignKey
ALTER TABLE "trade_charges" ADD CONSTRAINT "trade_charges_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_charges" ADD CONSTRAINT "trade_charges_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_charges" ADD CONSTRAINT "trade_charges_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "sales_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

