-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "creditNoteSequenceFy" TEXT,
ADD COLUMN     "debitNoteSequenceFy" TEXT,
ADD COLUMN     "invoiceSequenceFy" TEXT,
ADD COLUMN     "purchaseSequenceFy" TEXT;

-- AlterTable
ALTER TABLE "fiscal_year_closes" ADD COLUMN     "endAd" TIMESTAMP(3),
ADD COLUMN     "startAd" TIMESTAMP(3);


-- Every series starts from the year the shared marker had (numbers already
-- issued this year keep counting on).
UPDATE "companies" SET
  "invoiceSequenceFy" = "sequenceFiscalYear",
  "purchaseSequenceFy" = "sequenceFiscalYear",
  "creditNoteSequenceFy" = "sequenceFiscalYear",
  "debitNoteSequenceFy" = "sequenceFiscalYear";
