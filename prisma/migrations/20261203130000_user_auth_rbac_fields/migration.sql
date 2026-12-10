-- AlterTable
ALTER TABLE "users" ADD COLUMN "accessRole" TEXT;
ALTER TABLE "users" ADD COLUMN "azureOid" TEXT;
ALTER TABLE "users" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "users" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'active';
ALTER TABLE "users" ADD COLUMN "legacyNumericId" INTEGER;
ALTER TABLE "users" ADD COLUMN "userCode" TEXT;
ALTER TABLE "users" ADD COLUMN "businessFunction" TEXT;
ALTER TABLE "users" ADD COLUMN "team" TEXT DEFAULT 'Commercial';
ALTER TABLE "users" ADD COLUMN "license" TEXT DEFAULT 'SmartCRM Standard';
ALTER TABLE "users" ADD COLUMN "ownershipScope" TEXT DEFAULT 'none';
ALTER TABLE "users" ADD COLUMN "ownedCompanyIds" JSONB;
ALTER TABLE "users" ADD COLUMN "lastActiveAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "users_azureOid_key" ON "users"("azureOid");
CREATE UNIQUE INDEX "users_legacyNumericId_key" ON "users"("legacyNumericId");
CREATE UNIQUE INDEX "users_userCode_key" ON "users"("userCode");
CREATE INDEX "users_isActive_idx" ON "users"("isActive");
CREATE INDEX "users_status_idx" ON "users"("status");
