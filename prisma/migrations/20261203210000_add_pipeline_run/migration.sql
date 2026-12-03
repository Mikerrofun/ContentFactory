-- PipelineRun как корень прогона + артефакты-спутники (RetrievalBundle, EvalRun, GeneratedPost)
-- + PromptFileUsage (какие промпт-файлы использовались при генерации поста).
-- Старые данные EvalRun/GeneratedPost не жалко — пересоздаём с FK на PipelineRun.
BEGIN;

DROP TABLE IF EXISTS "PromptFileUsage";
DROP TABLE IF EXISTS "GeneratedPost";
DROP TABLE IF EXISTS "EvalRun";
DROP TABLE IF EXISTS "RetrievalBundle";
DROP TABLE IF EXISTS "PipelineRun";

CREATE TYPE "RunStatus" AS ENUM ('pending', 'retrieved', 'evaluated', 'generated', 'failed');

-- Корень прогона.
CREATE TABLE "PipelineRun" (
  "id" TEXT NOT NULL,
  "pillar" "PostType" NOT NULL,
  "anchorId" TEXT,
  "topic" TEXT,
  "format" TEXT,
  "status" "RunStatus" NOT NULL DEFAULT 'pending',
  "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "PipelineRun_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PipelineRun_pillar_createdAt_idx" ON "PipelineRun"("pillar", "createdAt");
CREATE INDEX "PipelineRun_anchorId_idx" ON "PipelineRun"("anchorId");

-- Собранный бандл (раньше в БД не писался).
CREATE TABLE "RetrievalBundle" (
  "pipelineRunId" TEXT NOT NULL,
  "context" TEXT NOT NULL,
  "chunks" JSONB NOT NULL,
  "composition" JSONB NOT NULL,
  "counters" JSONB NOT NULL,
  "proxy" JSONB NOT NULL,
  "truncated" BOOLEAN NOT NULL,
  "trace" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "RetrievalBundle_pkey" PRIMARY KEY ("pipelineRunId")
);
CREATE INDEX "RetrievalBundle_createdAt_idx" ON "RetrievalBundle"("createdAt");

-- Eval-прогон (снимок + оценки judge). Отходит от PipelineRun.
CREATE TABLE "EvalRun" (
  "id" TEXT NOT NULL,
  "pipelineRunId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "anchorId" TEXT,
  "composition" JSONB,
  "counters" JSONB,
  "truncated" BOOLEAN,
  "trace" JSONB,
  "proxy" JSONB,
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
CREATE UNIQUE INDEX "EvalRun_pipelineRunId_key" ON "EvalRun"("pipelineRunId");
CREATE INDEX "EvalRun_anchorId_createdAt_idx" ON "EvalRun"("anchorId", "createdAt");
CREATE INDEX "EvalRun_createdAt_idx" ON "EvalRun"("createdAt");

-- Сырой пост. Отходит от PipelineRun.
CREATE TABLE "GeneratedPost" (
  "id" TEXT NOT NULL,
  "pipelineRunId" TEXT,
  "pillar" "PostType" NOT NULL,
  "anchorId" TEXT,
  "topic" TEXT,
  "format" TEXT,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "fallback" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "GeneratedPost_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GeneratedPost_pipelineRunId_key" ON "GeneratedPost"("pipelineRunId");
CREATE INDEX "GeneratedPost_pillar_createdAt_idx" ON "GeneratedPost"("pillar", "createdAt");

-- Использованные промпт-файлы (имя + версия) при генерации поста.
CREATE TABLE "PromptFileUsage" (
  "id" TEXT NOT NULL,
  "generatedPostId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "PromptFileUsage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PromptFileUsage_generatedPostId_idx" ON "PromptFileUsage"("generatedPostId");

-- FK-связи.
ALTER TABLE "RetrievalBundle" ADD CONSTRAINT "RetrievalBundle_pipelineRunId_fkey"
  FOREIGN KEY ("pipelineRunId") REFERENCES "PipelineRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EvalRun" ADD CONSTRAINT "EvalRun_pipelineRunId_fkey"
  FOREIGN KEY ("pipelineRunId") REFERENCES "PipelineRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GeneratedPost" ADD CONSTRAINT "GeneratedPost_pipelineRunId_fkey"
  FOREIGN KEY ("pipelineRunId") REFERENCES "PipelineRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PromptFileUsage" ADD CONSTRAINT "PromptFileUsage_generatedPostId_fkey"
  FOREIGN KEY ("generatedPostId") REFERENCES "GeneratedPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;