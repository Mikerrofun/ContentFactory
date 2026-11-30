-- Удаляем неиспользуемые поля Chunk (тип case).
-- steps / result / incomeMilestone: по docs/Features(steps)/Chunking/case/case.md
-- эти данные хранятся внутри text (не дробятся), отдельные поля не заполняются
-- и не используются в retrieval. Проверено: у всех 627 строк значения NULL.
ALTER TABLE "Chunk" DROP COLUMN IF EXISTS "steps";
ALTER TABLE "Chunk" DROP COLUMN IF EXISTS "result";
ALTER TABLE "Chunk" DROP COLUMN IF EXISTS "incomeMilestone";