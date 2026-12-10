-- HIGH-10: Scope EmailMessageRecord to owning integration / user
ALTER TABLE "email_message_records" ADD COLUMN "integrationId" TEXT;
ALTER TABLE "email_message_records" ADD COLUMN "userId" TEXT;

-- Backfill integrationId/userId from mailbox participant match when possible is deferred;
-- new sync writes populate these columns. Indexes still allow null-scoped legacy rows.

CREATE INDEX "email_message_records_integrationId_idx" ON "email_message_records"("integrationId");
CREATE INDEX "email_message_records_userId_idx" ON "email_message_records"("userId");

ALTER TABLE "email_message_records"
  ADD CONSTRAINT "email_message_records_integrationId_fkey"
  FOREIGN KEY ("integrationId") REFERENCES "external_integrations"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "email_message_records"
  ADD CONSTRAINT "email_message_records_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "external_integrations_tenantId_idx" ON "external_integrations"("tenantId");

-- MED-08: Atomic MarketFact dedupe on (originKind, originRefId)
-- Keep the oldest row per non-null origin pair, drop later duplicates.
DELETE FROM "market_fact_records" AS m
USING "market_fact_records" AS d
WHERE m."originRefId" IS NOT NULL
  AND d."originRefId" IS NOT NULL
  AND m."originKind" = d."originKind"
  AND m."originRefId" = d."originRefId"
  AND m."createdAt" > d."createdAt";

CREATE UNIQUE INDEX "market_fact_records_originKind_originRefId_key"
  ON "market_fact_records"("originKind", "originRefId");
