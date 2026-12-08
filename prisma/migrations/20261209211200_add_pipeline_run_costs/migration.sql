-- Цена прогона по шагам (usage.cost); у старых прогонов NULL.
ALTER TABLE "PipelineRun" ADD COLUMN "costs" JSONB;
