-- CreateTable
CREATE TABLE "PunctuationRun" (
    "id" TEXT NOT NULL,
    "pipelineRunId" TEXT,
    "type" "PostType" NOT NULL,
    "status" TEXT NOT NULL,
    "diff" JSONB,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "score" DOUBLE PRECISION,
    "durationMs" INTEGER,
    "model" TEXT,
    "promptVersion" TEXT,
    "cost" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PunctuationRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PunctuationRun_pipelineRunId_idx" ON "PunctuationRun"("pipelineRunId");

-- CreateIndex
CREATE INDEX "PunctuationRun_type_createdAt_idx" ON "PunctuationRun"("type", "createdAt");

-- CreateIndex
CREATE INDEX "PunctuationRun_createdAt_idx" ON "PunctuationRun"("createdAt");

-- AddForeignKey
ALTER TABLE "PunctuationRun" ADD CONSTRAINT "PunctuationRun_pipelineRunId_fkey" FOREIGN KEY ("pipelineRunId") REFERENCES "PipelineRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
