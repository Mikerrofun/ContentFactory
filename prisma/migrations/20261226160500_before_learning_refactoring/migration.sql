-- AlterEnum
ALTER TYPE "ValidationTargetKind" ADD VALUE IF NOT EXISTS 'regenerated';

-- AlterTable
ALTER TABLE "Chunk" DROP COLUMN IF EXISTS "format";

-- AlterTable
ALTER TABLE "PipelineRun" DROP COLUMN IF EXISTS "format";

-- AlterTable
ALTER TABLE "GeneratedPost" DROP COLUMN IF EXISTS "format";
