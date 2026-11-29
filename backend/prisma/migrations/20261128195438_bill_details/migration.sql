-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "dueDate" TIMESTAMP(3),
ADD COLUMN     "orderedBy" TEXT,
ADD COLUMN     "vendorBillNumber" TEXT;

-- AlterTable
ALTER TABLE "sales_orders" ADD COLUMN     "dueDate" TIMESTAMP(3);
