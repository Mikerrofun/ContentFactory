-- CreateEnum
CREATE TYPE "RunSource" AS ENUM ('dev', 'cron', 'calibration');

-- CreateEnum
CREATE TYPE "PostReviewStatus" AS ENUM ('pending_review', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "ValidationTargetKind" AS ENUM ('generated', 'human_final');

-- DropForeignKey
ALTER TABLE "PromptFileUsage" DROP CONSTRAINT "PromptFileUsage_generatedPostId_fkey";

-- AlterTable
ALTER TABLE "Post" DROP COLUMN "chosen",
DROP COLUMN "fixHint",
DROP COLUMN "metrics",
DROP COLUMN "promptVersion",
DROP COLUMN "styleVersion",
DROP COLUMN "tactFlags",
ADD COLUMN     "anchorId" TEXT,
ADD COLUMN     "finalTitle" TEXT,
ADD COLUMN     "modelProfile" TEXT,
ADD COLUMN     "pipelineRunId" TEXT,
ADD COLUMN     "promptSnapshot" JSONB,
ADD COLUMN     "reviewStatus" "PostReviewStatus" NOT NULL DEFAULT 'approved',
ADD COLUMN     "source" "RunSource" NOT NULL DEFAULT 'cron',
ADD COLUMN     "title" TEXT NOT NULL,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "winnerAngleId" TEXT;

-- AlterTable
ALTER TABLE "PipelineRun" ADD COLUMN     "durationMs" INTEGER,
ADD COLUMN     "finalBody" TEXT,
ADD COLUMN     "finalTitle" TEXT,
ADD COLUMN     "finishedAt" TIMESTAMP(3),
ADD COLUMN     "modelProfile" TEXT,
ADD COLUMN     "promptSnapshot" JSONB,
ADD COLUMN     "source" "RunSource" NOT NULL DEFAULT 'dev',
ADD COLUMN     "stepErrors" JSONB;

-- AlterTable
ALTER TABLE "PromptGenerationsFiles" ADD COLUMN     "activeRevisionId" TEXT;

-- AlterTable
ALTER TABLE "ValidationFiles" ADD COLUMN     "activeRevisionId" TEXT;

-- AlterTable
ALTER TABLE "DraftJudge" ADD COLUMN     "winnerAngleId" TEXT,
ADD COLUMN     "winnerInstruction" TEXT;

-- AlterTable
ALTER TABLE "ValidationRun" ADD COLUMN     "costs" JSONB,
ADD COLUMN     "durationMs" INTEGER,
ADD COLUMN     "error" TEXT,
ADD COLUMN     "postId" TEXT,
ADD COLUMN     "stepErrors" JSONB;

ALTER TABLE "ValidationRun"
ALTER COLUMN "targetKind" DROP DEFAULT,
ALTER COLUMN "targetKind" TYPE "ValidationTargetKind" USING ("targetKind"::"ValidationTargetKind"),
ALTER COLUMN "targetKind" SET DEFAULT 'generated';

-- DropTable
DROP TABLE "PromptFileUsage";

-- CreateTable
CREATE TABLE "PromptRevision" (
    "id" TEXT NOT NULL,
    "registry" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "baseVersion" INTEGER,
    "text" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "diffFromPrev" TEXT,
    "changeSource" TEXT NOT NULL,
    "comment" TEXT,
    "switchEvents" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromptRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PromptRevision_registry_name_createdAt_idx" ON "PromptRevision"("registry", "name", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PromptRevision_registry_name_version_key" ON "PromptRevision"("registry", "name", "version");

-- CreateIndex
CREATE UNIQUE INDEX "PromptRevision_registry_name_contentHash_key" ON "PromptRevision"("registry", "name", "contentHash");

-- CreateIndex
CREATE INDEX "Chunk_type_depletion_idx" ON "Chunk"("type", "depletion");

-- CreateIndex
CREATE INDEX "Chunk_type_isHumanFinal_idx" ON "Chunk"("type", "isHumanFinal");

-- CreateIndex
CREATE UNIQUE INDEX "Post_pipelineRunId_key" ON "Post"("pipelineRunId");

-- CreateIndex
CREATE INDEX "Post_source_reviewStatus_createdAt_idx" ON "Post"("source", "reviewStatus", "createdAt");

-- CreateIndex
CREATE INDEX "PipelineRun_source_createdAt_idx" ON "PipelineRun"("source", "createdAt");

-- CreateIndex
CREATE INDEX "PipelineRun_source_status_createdAt_idx" ON "PipelineRun"("source", "status", "createdAt");

-- CreateIndex
CREATE INDEX "PipelineRun_status_createdAt_idx" ON "PipelineRun"("status", "createdAt");

-- CreateIndex
CREATE INDEX "PipelineRun_modelProfile_createdAt_idx" ON "PipelineRun"("modelProfile", "createdAt");

-- CreateIndex
CREATE INDEX "PipelineRun_promptSnapshot_idx" ON "PipelineRun" USING GIN ("promptSnapshot");

-- CreateIndex
CREATE INDEX "DraftJudge_winnerAngleId_idx" ON "DraftJudge"("winnerAngleId");

-- CreateIndex
CREATE INDEX "ValidationRun_pipelineRunId_targetKind_idx" ON "ValidationRun"("pipelineRunId", "targetKind");

-- CreateIndex
CREATE INDEX "ValidationRun_targetKind_type_createdAt_idx" ON "ValidationRun"("targetKind", "type", "createdAt");

-- CreateIndex
CREATE INDEX "ValidationRun_postId_idx" ON "ValidationRun"("postId");

-- AddForeignKey
ALTER TABLE "Post" ADD CONSTRAINT "Post_pipelineRunId_fkey" FOREIGN KEY ("pipelineRunId") REFERENCES "PipelineRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromptGenerationsFiles" ADD CONSTRAINT "PromptGenerationsFiles_activeRevisionId_fkey" FOREIGN KEY ("activeRevisionId") REFERENCES "PromptRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValidationFiles" ADD CONSTRAINT "ValidationFiles_activeRevisionId_fkey" FOREIGN KEY ("activeRevisionId") REFERENCES "PromptRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValidationRun" ADD CONSTRAINT "ValidationRun_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;
