-- AlterTable
ALTER TABLE "PipelineRun" ADD COLUMN     "promptConfigHash" TEXT;

-- CreateIndex
CREATE INDEX "PipelineRun_promptConfigHash_idx" ON "PipelineRun"("promptConfigHash");
