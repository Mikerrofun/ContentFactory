-- Удаляем неиспользуемые поля Chunk (тип case).
-- heroBio / sourceProof: по docs/Features(steps)/Chunking/case/case.md
-- эти данные хранятся внутри text (не дробятся), отдельные поля не заполняются
-- и не используются в retrieval. Проверено: у всех 627 строк значения NULL.
ALTER TABLE "Chunk" DROP COLUMN IF EXISTS "heroBio";
ALTER TABLE "Chunk" DROP COLUMN IF EXISTS "sourceProof";