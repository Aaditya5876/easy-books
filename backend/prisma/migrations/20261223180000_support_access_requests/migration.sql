-- GeoInfosys asks the client for support access; the client's admin accepts or rejects.
CREATE TABLE "support_access_requests" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestedById" TEXT,
    "requestedByName" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "duration" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "answeredAt" TIMESTAMP(3),
    "answeredById" TEXT,
    "answeredByName" TEXT,

    CONSTRAINT "support_access_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "support_access_requests_companyId_status_idx" ON "support_access_requests"("companyId", "status");
CREATE INDEX "support_access_requests_requestedById_idx" ON "support_access_requests"("requestedById");

ALTER TABLE "support_access_requests" ADD CONSTRAINT "support_access_requests_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "support_access_requests" ADD CONSTRAINT "support_access_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The client's admin asks GeoInfosys for help (the request is the permission).
CREATE TABLE "support_help_requests" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestedById" TEXT,
    "requestedByName" TEXT NOT NULL,
    "problem" TEXT NOT NULL,
    "files" JSONB,
    "duration" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMP(3),
    "acceptedById" TEXT,
    "acceptedByName" TEXT,
    "solvedAt" TIMESTAMP(3),
    "solvedByName" TEXT,
    "solvedNote" TEXT,
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "support_help_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "support_help_requests_companyId_status_idx" ON "support_help_requests"("companyId", "status");
CREATE INDEX "support_help_requests_status_createdAt_idx" ON "support_help_requests"("status", "createdAt");
CREATE INDEX "support_help_requests_requestedById_idx" ON "support_help_requests"("requestedById");

ALTER TABLE "support_help_requests" ADD CONSTRAINT "support_help_requests_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "support_help_requests" ADD CONSTRAINT "support_help_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
