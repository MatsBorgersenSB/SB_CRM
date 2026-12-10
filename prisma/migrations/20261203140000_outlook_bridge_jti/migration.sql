-- CreateTable
CREATE TABLE "outlook_bridge_jtis" (
    "jtiHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outlook_bridge_jtis_pkey" PRIMARY KEY ("jtiHash")
);

-- CreateIndex
CREATE INDEX "outlook_bridge_jtis_expiresAt_idx" ON "outlook_bridge_jtis"("expiresAt");
