-- CreateTable
CREATE TABLE "StatsDailyRollup" (
    "id" TEXT NOT NULL,
    "bucketDate" DATE NOT NULL,
    "source" "RunSource" NOT NULL,
    "modelProfile" TEXT NOT NULL,
    "pillar" "PostType" NOT NULL,
    "totalRuns" INTEGER NOT NULL DEFAULT 0,
    "generatedRuns" INTEGER NOT NULL DEFAULT 0,
    "failedRuns" INTEGER NOT NULL DEFAULT 0,
    "zombieRuns" INTEGER NOT NULL DEFAULT 0,
    "totalCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "goodCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "wastedCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "failedRunCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "retryWasteCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "reworkCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "durationSumMs" BIGINT NOT NULL DEFAULT 0,
    "durationCount" INTEGER NOT NULL DEFAULT 0,
    "durationsMs" JSONB NOT NULL,
    "stepsJson" JSONB NOT NULL,
    "modelsJson" JSONB NOT NULL,
    "pipelineErrorsJson" JSONB NOT NULL,
    "validationErrorsJson" JSONB NOT NULL,
    "qualityJson" JSONB NOT NULL,
    "promptConfigsJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StatsDailyRollup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StatsSyncState" (
    "id" TEXT NOT NULL,
    "rollupSchemaVersion" INTEGER NOT NULL DEFAULT 1,
    "syncToken" TEXT NOT NULL,
    "lastSyncedAt" TIMESTAMP(3) NOT NULL,
    "lastRunId" TEXT,
    "lastTerminalUpdatedAt" TIMESTAMP(3),
    "terminalRunsCount" INTEGER NOT NULL DEFAULT 0,
    "chunksFingerprint" TEXT,
    "inventorySnapshot" JSONB,
    "revisionsFingerprint" TEXT,
    "promptRevisionsSnapshot" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StatsSyncState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StatsDailyRollup_source_bucketDate_idx" ON "StatsDailyRollup"("source", "bucketDate");

-- CreateIndex
CREATE INDEX "StatsDailyRollup_bucketDate_idx" ON "StatsDailyRollup"("bucketDate");

-- CreateIndex
CREATE UNIQUE INDEX "StatsDailyRollup_bucketDate_source_modelProfile_pillar_key" ON "StatsDailyRollup"("bucketDate", "source", "modelProfile", "pillar");
