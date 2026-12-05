-- Убираем обратные указатели на PipelineRun (bundleId/evalRunId/generatedPostId):
-- они дублировали связь (дети и так имеют pipelineRunId FK). Данные детей не трогаются.
BEGIN;

ALTER TABLE "PipelineRun" DROP COLUMN IF EXISTS "bundleId";
ALTER TABLE "PipelineRun" DROP COLUMN IF EXISTS "evalRunId";
ALTER TABLE "PipelineRun" DROP COLUMN IF EXISTS "generatedPostId";

COMMIT;