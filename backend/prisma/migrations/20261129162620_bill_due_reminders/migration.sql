-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'BILL_DUE';

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "dueReminder" TEXT;

-- AlterTable
ALTER TABLE "sales_orders" ADD COLUMN     "dueReminder" TEXT;
