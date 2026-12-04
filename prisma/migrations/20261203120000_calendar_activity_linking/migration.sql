-- Unified Outlook Calendar & SmartCRM Activity Linking (v1 Phase 1 additive schema)

-- 1. Contact: normalized lowercase primaryEmail for indexed calendar/mail attendee lookups
ALTER TABLE "contact_registry" ADD COLUMN IF NOT EXISTS "primaryEmail" TEXT;
CREATE INDEX IF NOT EXISTS "contact_registry_primaryEmail_idx" ON "contact_registry"("primaryEmail");

-- 2. ExternalIntegration: persist granted OAuth scopes from Entra token responses
ALTER TABLE "external_integrations" ADD COLUMN IF NOT EXISTS "grantedScopes" TEXT;

-- 3. Activity: cross-mailbox calendar identity, sync state, transactionId, and indexed projectId
ALTER TABLE "activities" ADD COLUMN IF NOT EXISTS "projectId" TEXT;
ALTER TABLE "activities" ADD COLUMN IF NOT EXISTS "outlookICalUid" TEXT;
ALTER TABLE "activities" ADD COLUMN IF NOT EXISTS "outlookRecurrenceInstanceKey" TEXT;
ALTER TABLE "activities" ADD COLUMN IF NOT EXISTS "calendarSyncState" TEXT;
ALTER TABLE "activities" ADD COLUMN IF NOT EXISTS "calendarTransactionId" TEXT;

CREATE INDEX IF NOT EXISTS "activities_projectId_idx" ON "activities"("projectId");
CREATE UNIQUE INDEX IF NOT EXISTS "activities_outlookICalUid_outlookRecurrenceInstanceKey_key"
  ON "activities"("outlookICalUid", "outlookRecurrenceInstanceKey");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'activities_projectId_fkey'
  ) THEN
    ALTER TABLE "activities"
      ADD CONSTRAINT "activities_projectId_fkey"
      FOREIGN KEY ("projectId") REFERENCES "project_workspace"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 4. ActivityCalendarBinding: per-mailbox Microsoft Graph handles & sync diagnostics
CREATE TABLE IF NOT EXISTS "activity_calendar_bindings" (
  "id" TEXT NOT NULL,
  "activityId" TEXT NOT NULL,
  "userAzureOid" TEXT NOT NULL,
  "mailboxEmail" TEXT,
  "mailboxEventId" TEXT NOT NULL,
  "isOrganizer" BOOLEAN NOT NULL DEFAULT false,
  "etag" TEXT,
  "changeKey" TEXT,
  "webLink" TEXT,
  "joinUrl" TEXT,
  "lastSyncedAt" TIMESTAMP(3),
  "lastSyncStatus" TEXT NOT NULL DEFAULT 'ok',
  "lastSyncErrorCode" TEXT,
  "lastGraphRequestId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "activity_calendar_bindings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "activity_calendar_bindings_userAzureOid_mailboxEventId_key"
  ON "activity_calendar_bindings"("userAzureOid", "mailboxEventId");
CREATE UNIQUE INDEX IF NOT EXISTS "activity_calendar_bindings_activityId_userAzureOid_key"
  ON "activity_calendar_bindings"("activityId", "userAzureOid");
CREATE INDEX IF NOT EXISTS "activity_calendar_bindings_activityId_idx"
  ON "activity_calendar_bindings"("activityId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'activity_calendar_bindings_activityId_fkey'
  ) THEN
    ALTER TABLE "activity_calendar_bindings"
      ADD CONSTRAINT "activity_calendar_bindings_activityId_fkey"
      FOREIGN KEY ("activityId") REFERENCES "activities"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- 5. ActivityContact: canonical Contact Registry links with provenance tracking
CREATE TABLE IF NOT EXISTS "activity_contacts" (
  "id" TEXT NOT NULL,
  "activityId" TEXT NOT NULL,
  "contactId" TEXT NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'manual_added',
  "role" TEXT,
  "addedByOid" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "activity_contacts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "activity_contacts_activityId_contactId_key"
  ON "activity_contacts"("activityId", "contactId");
CREATE INDEX IF NOT EXISTS "activity_contacts_contactId_idx"
  ON "activity_contacts"("contactId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'activity_contacts_activityId_fkey'
  ) THEN
    ALTER TABLE "activity_contacts"
      ADD CONSTRAINT "activity_contacts_activityId_fkey"
      FOREIGN KEY ("activityId") REFERENCES "activities"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'activity_contacts_contactId_fkey'
  ) THEN
    ALTER TABLE "activity_contacts"
      ADD CONSTRAINT "activity_contacts_contactId_fkey"
      FOREIGN KEY ("contactId") REFERENCES "contact_registry"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- 6. ActivityCompany: explicitly attached Companies (unioned with derived contact companies)
CREATE TABLE IF NOT EXISTS "activity_companies" (
  "id" TEXT NOT NULL,
  "activityId" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "addedByOid" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "activity_companies_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "activity_companies_activityId_companyId_key"
  ON "activity_companies"("activityId", "companyId");
CREATE INDEX IF NOT EXISTS "activity_companies_companyId_idx"
  ON "activity_companies"("companyId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'activity_companies_activityId_fkey'
  ) THEN
    ALTER TABLE "activity_companies"
      ADD CONSTRAINT "activity_companies_activityId_fkey"
      FOREIGN KEY ("activityId") REFERENCES "activities"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'activity_companies_companyId_fkey'
  ) THEN
    ALTER TABLE "activity_companies"
      ADD CONSTRAINT "activity_companies_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "company_registry"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
