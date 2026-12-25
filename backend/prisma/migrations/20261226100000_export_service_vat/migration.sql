-- Exported services are zero-rated only when billed in foreign currency
-- (Finance Ordinance No. 21 of 2083): each sales line keeps GOODS / SERVICE.
-- Lines saved before this stay NULL (unknown).

-- AlterTable
ALTER TABLE "sales_order_items" ADD COLUMN "lineType" TEXT;
