-- Eval-трекинг retrieval: единая таблица RetrieveTracking.
-- Строка type=tracker (детерминированный снимок) и type=llmFinalTracker (оценки judge)
-- одного прогона связаны общим runId.
CREATE TYPE "RetrieveTrackingType" AS ENUM ('tracker', 'llmFinalTracker');

CREATE TABLE "RetrieveTracking" (
  "id" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "type" "RetrieveTrackingType" NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  -- tracker (type = tracker)
  "anchorId" TEXT,
  "composition" JSONB,
  "counters" JSONB,
  "truncated" BOOLEAN,
  "trace" JSONB,

  -- llmFinalTracker (type = llmFinalTracker)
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

  CONSTRAINT "RetrieveTracking_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RetrieveTracking_type_createdAt_idx" ON "RetrieveTracking"("type", "createdAt");
CREATE INDEX "RetrieveTracking_anchorId_createdAt_idx" ON "RetrieveTracking"("anchorId", "createdAt");
CREATE INDEX "RetrieveTracking_runId_idx" ON "RetrieveTracking"("runId");