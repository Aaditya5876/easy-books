-- Private papers on the employee and on a leave request (never in Memo).
ALTER TABLE "employees" ADD COLUMN "documents" JSONB;
ALTER TABLE "leave_requests" ADD COLUMN "attachments" JSONB;

-- Every quotation is listed in Memo → Quotations: file the ones made before
-- this change (those that don't have an entry yet).
INSERT INTO "memo_documents" (
  "id", "companyId", "category", "referenceId", "title", "linkedReference",
  "dateAd", "dateBs", "validUntil", "clientName", "clientContact", "clientAddress",
  "description", "amount", "status", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid()::text, q."companyId", 'quotation', q."id",
  LEFT('Quotation - ' || q."clientName" || ' - ' || q."quotationNumber", 190), LEFT(q."quotationNumber", 190),
  q."dateAd", q."dateBs", q."validUntil", q."clientName", q."clientContact", q."clientAddress",
  q."description", q."totalAmount",
  CASE q."remark"
    WHEN 'QUOTED' THEN 'Quoted' WHEN 'WORK_DONE' THEN 'Work-done' WHEN 'CANCELLED' THEN 'Cancelled'
    WHEN 'REVISED' THEN 'Revised' WHEN 'BILLED' THEN 'Billed' END,
  q."createdAt", NOW()
FROM "quotations" q
WHERE NOT EXISTS (
  SELECT 1 FROM "memo_documents" m WHERE m."companyId" = q."companyId" AND m."category" = 'quotation' AND m."referenceId" = q."id"
);
