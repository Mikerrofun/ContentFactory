-- v6: детерминированный прокси (factCoverage/typeCoverage/nearDupSurvived) в строке EvalRun.
-- Старые строки EvalRun не нужны (формат снимка изменился) — чистим.
DELETE FROM "EvalRun";

ALTER TABLE "EvalRun" ADD COLUMN "proxy" JSONB;