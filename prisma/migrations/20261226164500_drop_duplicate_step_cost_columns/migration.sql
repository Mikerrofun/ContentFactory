-- AlterTable
ALTER TABLE "EvalRun" DROP COLUMN IF EXISTS "cost";

-- AlterTable
ALTER TABLE "RegenerationRun" DROP COLUMN IF EXISTS "cost";

-- AlterTable
ALTER TABLE "PunctuationRun" DROP COLUMN IF EXISTS "cost";
