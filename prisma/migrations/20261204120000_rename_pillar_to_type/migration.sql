-- Rename duplicate column pillar -> type (PostType) in pipeline models.
-- Data is preserved (rename, not drop). Indexes renamed to match Prisma's derived names.
ALTER TABLE "PipelineRun" RENAME COLUMN "pillar" TO "type";
ALTER TABLE "GeneratedPost" RENAME COLUMN "pillar" TO "type";

ALTER INDEX "PipelineRun_pillar_createdAt_idx" RENAME TO "PipelineRun_type_createdAt_idx";
ALTER INDEX "GeneratedPost_pillar_createdAt_idx" RENAME TO "GeneratedPost_type_createdAt_idx";