-- AlterTable: scope ExternalIntegration to owning SmartCRM User.id (CRIT-04 / MED-06)
ALTER TABLE "external_integrations" ADD COLUMN "userId" TEXT;

-- Backfill existing integrations from matching User.azureOid where available
UPDATE "external_integrations" AS ei
SET "userId" = u."id"
FROM "users" AS u
WHERE ei."userId" IS NULL
  AND ei."userObjectId" IS NOT NULL
  AND u."azureOid" = ei."userObjectId";

-- CreateIndex
CREATE INDEX "external_integrations_userId_idx" ON "external_integrations"("userId");
CREATE INDEX "external_integrations_userObjectId_idx" ON "external_integrations"("userObjectId");

-- AddForeignKey
ALTER TABLE "external_integrations"
  ADD CONSTRAINT "external_integrations_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: single-use user-bound M365 OAuth state nonces (MED-06)
CREATE TABLE "m365_oauth_states" (
    "stateHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "azureOid" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "m365_oauth_states_pkey" PRIMARY KEY ("stateHash")
);

-- CreateIndex
CREATE INDEX "m365_oauth_states_userId_idx" ON "m365_oauth_states"("userId");
CREATE INDEX "m365_oauth_states_expiresAt_idx" ON "m365_oauth_states"("expiresAt");
