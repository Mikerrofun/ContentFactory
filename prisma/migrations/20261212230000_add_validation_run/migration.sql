-- CreateTable
CREATE TABLE "ValidationRun" (
    "id" TEXT NOT NULL,
    "generatedPostId" TEXT,
    "pipelineRunId" TEXT,
    "targetKind" TEXT NOT NULL DEFAULT 'generated',
    "inputText" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "type" "PostType" NOT NULL,
    "analysis" JSONB NOT NULL,
    "checks" JSONB NOT NULL,
    "summary" JSONB,
    "editorText" TEXT,
    "editorDiff" JSONB,
    "decision" TEXT,
    "verdict" "Verdict",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ValidationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BestPassport" (
    "chunkId" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "passports" JSONB NOT NULL,
    "llmModel" TEXT,
    "llmPromptVersion" TEXT,
    "llmProcessedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BestPassport_pkey" PRIMARY KEY ("chunkId")
);

-- CreateIndex
CREATE UNIQUE INDEX "ValidationRun_generatedPostId_key" ON "ValidationRun"("generatedPostId");

-- CreateIndex
CREATE UNIQUE INDEX "ValidationRun_pipelineRunId_key" ON "ValidationRun"("pipelineRunId");

-- CreateIndex
CREATE INDEX "ValidationRun_type_createdAt_idx" ON "ValidationRun"("type", "createdAt");

-- CreateIndex
CREATE INDEX "ValidationRun_pipelineRunId_idx" ON "ValidationRun"("pipelineRunId");

-- CreateIndex
CREATE INDEX "ValidationRun_createdAt_idx" ON "ValidationRun"("createdAt");

-- AddForeignKey
ALTER TABLE "ValidationRun" ADD CONSTRAINT "ValidationRun_generatedPostId_fkey" FOREIGN KEY ("generatedPostId") REFERENCES "GeneratedPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValidationRun" ADD CONSTRAINT "ValidationRun_pipelineRunId_fkey" FOREIGN KEY ("pipelineRunId") REFERENCES "PipelineRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BestPassport" ADD CONSTRAINT "BestPassport_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "Chunk"("id") ON DELETE CASCADE ON UPDATE CASCADE;

