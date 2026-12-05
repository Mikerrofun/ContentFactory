-- Обратные указатели на PipelineRun (FK run→ребёнок, nullable, ON DELETE SET NULL),
-- чтобы из строки PipelineRun можно было кликнуть к артефактам (в т.ч. в Neon).
-- Данные НЕ теряются: колонки аддитивные, существующие строки бэкфиллятся из детей.
BEGIN;

ALTER TABLE "PipelineRun" ADD COLUMN "bundleId" TEXT;
ALTER TABLE "PipelineRun" ADD COLUMN "evalRunId" TEXT;
ALTER TABLE "PipelineRun" ADD COLUMN "generatedPostId" TEXT;

CREATE UNIQUE INDEX "PipelineRun_bundleId_key" ON "PipelineRun"("bundleId");
CREATE UNIQUE INDEX "PipelineRun_evalRunId_key" ON "PipelineRun"("evalRunId");
CREATE UNIQUE INDEX "PipelineRun_generatedPostId_key" ON "PipelineRun"("generatedPostId");

ALTER TABLE "PipelineRun" ADD CONSTRAINT "PipelineRun_bundleId_fkey"
  FOREIGN KEY ("bundleId") REFERENCES "RetrievalBundle"("pipelineRunId") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PipelineRun" ADD CONSTRAINT "PipelineRun_evalRunId_fkey"
  FOREIGN KEY ("evalRunId") REFERENCES "EvalRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PipelineRun" ADD CONSTRAINT "PipelineRun_generatedPostId_fkey"
  FOREIGN KEY ("generatedPostId") REFERENCES "GeneratedPost"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill существующих прогонов из детей.
UPDATE "PipelineRun" SET "bundleId" = sub."pipelineRunId"
  FROM "RetrievalBundle" sub WHERE sub."pipelineRunId" = "PipelineRun"."id";
UPDATE "PipelineRun" SET "evalRunId" = sub."id"
  FROM "EvalRun" sub WHERE sub."pipelineRunId" = "PipelineRun"."id";
UPDATE "PipelineRun" SET "generatedPostId" = sub."id"
  FROM "GeneratedPost" sub WHERE sub."pipelineRunId" = "PipelineRun"."id";

COMMIT;