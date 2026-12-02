-- PostType → 4 пиллара (human/proof/method/trust) + таблица GeneratedPost.
-- Старые значения proof_case/proof_path → proof. Enum пересоздаём (Postgres не умеет DROP VALUE).
BEGIN;

CREATE TYPE "PostType_new" AS ENUM ('human', 'proof', 'method', 'trust');

ALTER TABLE "Post" ALTER COLUMN "type" TYPE "PostType_new"
  USING (CASE WHEN "type"::text IN ('proof_case', 'proof_path') THEN 'proof' ELSE "type"::text END)::"PostType_new";
ALTER TABLE "Rule" ALTER COLUMN "type" TYPE "PostType_new"
  USING (CASE WHEN "type"::text IN ('proof_case', 'proof_path') THEN 'proof' ELSE "type"::text END)::"PostType_new";
ALTER TABLE "Episode" ALTER COLUMN "type" TYPE "PostType_new"
  USING (CASE WHEN "type"::text IN ('proof_case', 'proof_path') THEN 'proof' ELSE "type"::text END)::"PostType_new";

DROP TYPE "PostType";
ALTER TYPE "PostType_new" RENAME TO "PostType";

CREATE TABLE "GeneratedPost" (
  "id" TEXT NOT NULL,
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

CREATE INDEX "GeneratedPost_pillar_createdAt_idx" ON "GeneratedPost"("pillar", "createdAt");

COMMIT;