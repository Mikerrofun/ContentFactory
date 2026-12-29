-- CreateEnum
CREATE TYPE "DepletionTarget" AS ENUM ('dev', 'cron');

-- CreateEnum
CREATE TYPE "DepletionRunStatus" AS ENUM ('done', 'failed');

-- CreateEnum
CREATE TYPE "DepletionLedgerStatus" AS ENUM ('pending', 'committed', 'reverted');

-- CreateEnum
CREATE TYPE "DepletionChunkRole" AS ENUM ('anchor', 'donor', 'spice');

-- CreateEnum
CREATE TYPE "CooldownTier" AS ENUM ('none', 'soft', 'medium', 'high');

-- CreateTable
CREATE TABLE "DepletionRun" (
    "id" TEXT NOT NULL,
    "pipelineRunId" TEXT,
    "target" "DepletionTarget" NOT NULL,
    "status" "DepletionRunStatus" NOT NULL,
    "costs" JSONB,
    "stepErrors" JSONB,
    "durationMs" INTEGER,
    "postFacts" JSONB,
    "thresholdsSnapshot" JSONB,
    "statsJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DepletionRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChunkDepletionLedger" (
    "id" TEXT NOT NULL,
    "depletionRunId" TEXT,
    "chunkId" TEXT NOT NULL,
    "pipelineRunId" TEXT,
    "reviewSetId" TEXT,
    "postId" TEXT,
    "target" "DepletionTarget" NOT NULL,
    "role" "DepletionChunkRole" NOT NULL,
    "plannedDelta" DOUBLE PRECISION NOT NULL,
    "plannedFactsUsed" JSONB,
    "plannedBundleHit" BOOLEAN NOT NULL,
    "plannedCooldownTier" "CooldownTier" NOT NULL,
    "plannedCooldownDays" INTEGER,
    "plannedCooldownUntil" TIMESTAMP(3),
    "factMatches" JSONB,
    "status" "DepletionLedgerStatus" NOT NULL DEFAULT 'pending',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "ChunkDepletionLedger_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DepletionRun_pipelineRunId_idx" ON "DepletionRun"("pipelineRunId");

-- CreateIndex
CREATE INDEX "DepletionRun_target_createdAt_idx" ON "DepletionRun"("target", "createdAt");

-- CreateIndex
CREATE INDEX "ChunkDepletionLedger_pipelineRunId_status_idx" ON "ChunkDepletionLedger"("pipelineRunId", "status");

-- CreateIndex
CREATE INDEX "ChunkDepletionLedger_reviewSetId_status_idx" ON "ChunkDepletionLedger"("reviewSetId", "status");

-- CreateIndex
CREATE INDEX "ChunkDepletionLedger_depletionRunId_idx" ON "ChunkDepletionLedger"("depletionRunId");

-- Partial index for fast lookup of active pending ledger entries
CREATE INDEX "ChunkDepletionLedger_pending_target_chunk_review_idx"
ON "ChunkDepletionLedger" ("target", "chunkId", "reviewSetId")
WHERE "status" = 'pending';

-- AddForeignKey
ALTER TABLE "DepletionRun" ADD CONSTRAINT "DepletionRun_pipelineRunId_fkey" FOREIGN KEY ("pipelineRunId") REFERENCES "PipelineRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChunkDepletionLedger" ADD CONSTRAINT "ChunkDepletionLedger_depletionRunId_fkey" FOREIGN KEY ("depletionRunId") REFERENCES "DepletionRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChunkDepletionLedger" ADD CONSTRAINT "ChunkDepletionLedger_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "Chunk"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChunkDepletionLedger" ADD CONSTRAINT "ChunkDepletionLedger_pipelineRunId_fkey" FOREIGN KEY ("pipelineRunId") REFERENCES "PipelineRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChunkDepletionLedger" ADD CONSTRAINT "ChunkDepletionLedger_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE SET NULL ON UPDATE CASCADE;
