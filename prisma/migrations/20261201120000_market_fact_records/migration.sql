-- Living Market Intelligence facts created manually, promoted from findings/research, or fetched by authoritative watchers.
CREATE TABLE IF NOT EXISTS "market_fact_records" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "placeId" TEXT NOT NULL,
  "placeLabel" TEXT NOT NULL,
  "subjects" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "dealTerms" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "statement" TEXT NOT NULL,
  "offerLine" TEXT NOT NULL,
  "qualificationQuestion" TEXT,
  "offerImplication" TEXT,
  "deadlineDate" TEXT,
  "windowLabel" TEXT,
  "asOf" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "sourceUrl" TEXT,
  "originKind" TEXT NOT NULL DEFAULT 'manual',
  "originRefId" TEXT,
  "decision" TEXT,
  "decidedBy" TEXT,
  "decidedAt" TIMESTAMP(3),
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "market_fact_records_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "market_fact_records_placeId_decision_idx"
  ON "market_fact_records"("placeId", "decision");

CREATE INDEX IF NOT EXISTS "market_fact_records_originKind_originRefId_idx"
  ON "market_fact_records"("originKind", "originRefId");
