-- VAT Act s.29 (Finance Ordinance 2083): issued bills and notes are cancelled, never deleted or altered.
ALTER TABLE "sales_orders" ADD COLUMN "cancelledAt" TIMESTAMP(3),
ADD COLUMN "cancelReason" TEXT,
ADD COLUMN "cancelledBy" TEXT;

ALTER TABLE "purchase_orders" ADD COLUMN "cancelledAt" TIMESTAMP(3),
ADD COLUMN "cancelReason" TEXT,
ADD COLUMN "cancelledBy" TEXT;

ALTER TABLE "credit_notes" ADD COLUMN "cancelledAt" TIMESTAMP(3),
ADD COLUMN "cancelReason" TEXT;

ALTER TABLE "debit_notes" ADD COLUMN "cancelledAt" TIMESTAMP(3),
ADD COLUMN "cancelReason" TEXT;
