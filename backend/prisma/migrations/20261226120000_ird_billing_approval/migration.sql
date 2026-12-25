-- IRD approval to issue electronic bills (Finance Ordinance 2083).

-- AlterTable
ALTER TABLE "companies" ADD COLUMN "irdBillingApprovalNumber" TEXT,
ADD COLUMN "irdBillingApprovalDate" TIMESTAMP(3);
