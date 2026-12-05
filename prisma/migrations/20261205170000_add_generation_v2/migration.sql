-- Генерация v2: GeneratedPost.promptDraft/prompt + DraftJudge/DraftJudgeStep.
-- Данные не теряем: колонки добавляются nullable, таблицы новые.
BEGIN;

ALTER TABLE "GeneratedPost" ADD COLUMN "promptDraft" TEXT;
ALTER TABLE "GeneratedPost" ADD COLUMN "prompt" TEXT;

CREATE TABLE "DraftJudge" (
  "id" TEXT NOT NULL,
  "generatedPostId" TEXT NOT NULL,
  "promptFileVersion" TEXT NOT NULL,
  "drafts" JSONB NOT NULL,
  "winnerLabel" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "DraftJudge_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DraftJudge_generatedPostId_key" ON "DraftJudge"("generatedPostId");

CREATE TABLE "DraftJudgeStep" (
  "id" TEXT NOT NULL,
  "draftJudgeId" TEXT NOT NULL,
  "step" INTEGER NOT NULL,
  "leftLabel" TEXT NOT NULL,
  "rightLabel" TEXT NOT NULL,
  "winnerLabel" TEXT NOT NULL,
  "justification" TEXT NOT NULL,

  CONSTRAINT "DraftJudgeStep_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DraftJudgeStep_draftJudgeId_idx" ON "DraftJudgeStep"("draftJudgeId");

ALTER TABLE "DraftJudge" ADD CONSTRAINT "DraftJudge_generatedPostId_fkey"
  FOREIGN KEY ("generatedPostId") REFERENCES "GeneratedPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DraftJudgeStep" ADD CONSTRAINT "DraftJudgeStep_draftJudgeId_fkey"
  FOREIGN KEY ("draftJudgeId") REFERENCES "DraftJudge"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;