-- Generation: GeneratedPost.status (GeneratedPostStatus) для отслеживания шагов.
-- Данные не теряем: enum + колонка с DEFAULT 'pending'.
BEGIN;

CREATE TYPE "GeneratedPostStatus" AS ENUM ('pending', 'assembled', 'cleaned', 'drafted', 'judged', 'titled', 'done', 'failed');

ALTER TABLE "GeneratedPost" ADD COLUMN "status" "GeneratedPostStatus" NOT NULL DEFAULT 'pending';

COMMIT;