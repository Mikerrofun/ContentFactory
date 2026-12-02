-- Промпт-файлы генерации (по строке на файл правил). Читаются скриптом сборки промпта.
CREATE TABLE "PromptGenerationsFiles" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "fileVersion" TEXT NOT NULL DEFAULT '1',
  "order" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "PromptGenerationsFiles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PromptGenerationsFiles_name_key" ON "PromptGenerationsFiles"("name");
CREATE INDEX "PromptGenerationsFiles_order_idx" ON "PromptGenerationsFiles"("order");