-- Консолидация eval-трекинга в единую таблицу EvalRun (один тип, одна строка на прогон).
-- Старые данные не нужны: дропаем таблицу RetrieveTracking и enum RetrieveTrackingType.
DROP TABLE IF EXISTS "RetrieveTracking";
DROP TYPE IF EXISTS "RetrieveTrackingType";

CREATE TABLE "EvalRun" (
  "id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  -- снимок (TrackerSnapshot)
  "anchorId" TEXT,
  "composition" JSONB,
  "counters" JSONB,
  "truncated" BOOLEAN,
  "trace" JSONB,

  -- оценки judge (FinalReport; null при сбое)
  "coherence" INTEGER,
  "coverage" INTEGER,
  "legibility" INTEGER,
  "noise" INTEGER,
  "composite" DOUBLE PRECISION,
  "reasoning" JSONB,
  "judgeModel" TEXT,
  "promptVersion" TEXT,
  "cost" DOUBLE PRECISION,

  "error" BOOLEAN NOT NULL DEFAULT false,
  "errorMsg" TEXT,

  CONSTRAINT "EvalRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EvalRun_anchorId_createdAt_idx" ON "EvalRun"("anchorId", "createdAt");
CREATE INDEX "EvalRun_createdAt_idx" ON "EvalRun"("createdAt");