-- AlterTable
ALTER TABLE "ValidationRun" DROP COLUMN "decision",
DROP COLUMN "editorDiff",
DROP COLUMN "editorText";

-- CreateTable
CREATE TABLE "RegenerationRun" (
    "id" TEXT NOT NULL,
    "pipelineRunId" TEXT,
    "type" "PostType" NOT NULL,
    "status" TEXT NOT NULL,
    "mode" TEXT,
    "usedFullBundle" BOOLEAN NOT NULL DEFAULT false,
    "oldText" TEXT NOT NULL,
    "regeneratedText" TEXT,
    "diff" JSONB,
    "inputIssues" JSONB NOT NULL,
    "bestExampleIds" JSONB,
    "model" TEXT,
    "promptVersion" TEXT,
    "cost" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RegenerationRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RegenerationRun_type_createdAt_idx" ON "RegenerationRun"("type", "createdAt");

-- CreateIndex
CREATE INDEX "RegenerationRun_pipelineRunId_idx" ON "RegenerationRun"("pipelineRunId");

-- CreateIndex
CREATE INDEX "RegenerationRun_createdAt_idx" ON "RegenerationRun"("createdAt");

-- AddForeignKey
ALTER TABLE "RegenerationRun" ADD CONSTRAINT "RegenerationRun_pipelineRunId_fkey" FOREIGN KEY ("pipelineRunId") REFERENCES "PipelineRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
