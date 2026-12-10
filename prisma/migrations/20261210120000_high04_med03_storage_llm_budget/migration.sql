-- HIGH-04: Durable raw materials + commercial packages (leave /tmp/pipeline-db.json)
CREATE TABLE "raw_materials" (
    "id" SERIAL NOT NULL,
    "materialId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "materialType" TEXT NOT NULL,
    "capacityUtilization" DOUBLE PRECISION NOT NULL,
    "currentTelemetry" TEXT NOT NULL,
    "flowVelocity" TEXT NOT NULL,
    "criticalStatus" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "raw_materials_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "raw_materials_materialId_key" ON "raw_materials"("materialId");
CREATE INDEX "raw_materials_location_idx" ON "raw_materials"("location");

CREATE TABLE "raw_material_metrics" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "metrics" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "raw_material_metrics_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "commercial_packages" (
    "id" SERIAL NOT NULL,
    "packageId" TEXT NOT NULL,
    "documentSetId" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "clientName" TEXT,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "parentPackageId" TEXT,
    "recipient" TEXT,
    "sentAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "members" JSONB NOT NULL DEFAULT '[]',
    "summary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "commercial_packages_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "commercial_packages_packageId_key" ON "commercial_packages"("packageId");
CREATE INDEX "commercial_packages_dealId_idx" ON "commercial_packages"("dealId");
CREATE INDEX "commercial_packages_kind_idx" ON "commercial_packages"("kind");

-- MED-03: Persistent LLM budget spend across serverless instances
CREATE TABLE "llm_budget_spend" (
    "periodKey" TEXT NOT NULL,
    "spendUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "llm_budget_spend_pkey" PRIMARY KEY ("periodKey")
);
