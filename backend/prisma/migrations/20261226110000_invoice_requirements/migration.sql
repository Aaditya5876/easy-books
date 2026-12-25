-- IRD invoice notice (7 Sep 2026): HS code on items and bill lines; print count
-- (first print = original, later = numbered copies).

-- AlterTable
ALTER TABLE "inventory_items" ADD COLUMN "hsCode" TEXT;

-- AlterTable
ALTER TABLE "sales_order_items" ADD COLUMN "hsCode" TEXT;

-- AlterTable
ALTER TABLE "sales_orders" ADD COLUMN "printCount" INTEGER NOT NULL DEFAULT 0;
