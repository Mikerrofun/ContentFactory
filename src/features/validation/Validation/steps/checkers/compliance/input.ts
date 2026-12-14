// Loaders compliance: специфичный промт — только ValidationFiles; полный GUARDRAILS —
// из PromptGenerationsFiles целиком (зеркало loadRules судьи), без дистиллята.
// Локальные .md нужны лишь сидам; рантайм файлы не читает, фолбэка в коде нет.
// Общий base-промт субагентов прибавляет раннер (см. steps/checkers/run-checker.ts).
import { prisma } from "@/db/prisma";
import { COMPLIANCE_PROMPT_FILE, GUARDRAILS_FILE } from "../../../config/validation.config";
import { loadValidationFile } from "@/features/validation/lib/load-validation-files";

export async function loadCompliancePrompt(): Promise<{ text: string; version: string }> {
  return loadValidationFile(COMPLIANCE_PROMPT_FILE);
}

export async function loadGuardrails(): Promise<{ text: string; version: string }> {
  const row = await prisma.promptGenerationsFiles.findUnique({
    where: { name: GUARDRAILS_FILE },
    select: { text: true, fileVersion: true },
  });
  if (!row) throw new Error(`Строка правил ${GUARDRAILS_FILE} не найдена в БД (PromptGenerationsFiles)`);
  return { text: row.text, version: row.fileVersion };
}
