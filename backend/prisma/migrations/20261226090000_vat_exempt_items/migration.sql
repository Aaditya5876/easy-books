-- VAT-exempt goods and services (VAT Act Schedule 1) on items and bill lines.

-- AlterTable
ALTER TABLE "inventory_items" ADD COLUMN "vatExempt" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "sales_order_items" ADD COLUMN "vatExempt" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "purchase_order_items" ADD COLUMN "vatExempt" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "sales_orders" ADD COLUMN "taxableAmount" DECIMAL(14,2),
ADD COLUMN "exemptAmount" DECIMAL(14,2);

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN "taxableAmount" DECIMAL(14,2),
ADD COLUMN "exemptAmount" DECIMAL(14,2);

-- AlterTable
ALTER TABLE "credit_notes" ADD COLUMN "exemptAmount" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "debit_notes" ADD COLUMN "exemptAmount" DECIMAL(14,2) NOT NULL DEFAULT 0;
