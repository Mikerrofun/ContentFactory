// Персист валидации: строка ValidationRun создаётся в начале прогона (analysis/checks пишутся по ходу),
// в конце дописываются финальные analysis/checks/verdict/summary; плюс upsert BestPassport.
// Метрики живут внутри JSON паспорта (schema.md §2.1) — отдельных скалярных колонок нет.
import { createHash } from "node:crypto";
import { prisma } from "@/db/prisma";
import { Prisma } from "@/generated/prisma/client";
import { pillarToPostType } from "@/features/generation/BodyGeneration/lib/persist-generation";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import { isMissingParentError } from "@/features/pipeline/lib/prisma-errors";
import type { TextPassport } from "../Validation/steps/analyst/types";
import type { CheckerEntry } from "../Validation/steps/checkers/types";
import type { ValidationVerdict } from "../Validation/steps/checkers/verdict";
import type { ValidationSummary } from "../Validation/steps/synthesizer/types";
import type { AnalysisEntry } from "../Validation/types/validation-flow.types";

export function inputHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export interface SaveValidationRunInput {
  generatedPostId: string | null;
  pipelineRunId: string | null;
  pillar: Pillar;
  inputText: string;
  analysis: AnalysisEntry[];
  // Заключения субагентов-чекеров раунда (groundedness и будущие). Метрики агента код не
  // досчитывает: метрика прогона — score; производные числа позже посчитает код из issues.
  checks: CheckerEntry[];
  // Вердикт считает код по score/severity уцелевших чекеров (steps/checkers/verdict.ts).
  verdict: ValidationVerdict | null;
  // Сводка синтезатора по всем чекерам раунда (ValidationRun.summary).
  summary?: ValidationSummary | null;
}

export type ValidationRunClient = Pick<typeof prisma, "validationRun">;

export interface PersistValidationDeps {
  client?: ValidationRunClient;
}

export interface StartValidationRunInput {
  generatedPostId: string | null;
  pipelineRunId: string | null;
  pillar: Pillar;
  inputText: string;
}

// Создаёт (или сбрасывает существующую по generatedPostId) строку ValidationRun в начале валидации:
// analysis/checks пустые, verdict/summary null. Повторный прогон того же generatedPostId
// сбрасывает строку под новый прогон. При ошибке БД — null: наблюдаемость не должна ронять валидацию.
export async function startValidationRun(
  input: StartValidationRunInput,
  deps: PersistValidationDeps = {},
): Promise<string | null> {
  const client = deps.client ?? prisma;
  const base = {
    pipelineRunId: input.pipelineRunId,
    targetKind: "generated",
    inputText: input.inputText,
    inputHash: inputHash(input.inputText),
    type: pillarToPostType(input.pillar),
    analysis: [] as unknown as Prisma.InputJsonValue,
    checks: [] as unknown as Prisma.InputJsonValue,
    verdict: null,
    summary: Prisma.JsonNull,
  };
  try {
    if (!input.generatedPostId) {
      const row = await client.validationRun.create({ data: { ...base, generatedPostId: null }, select: { id: true } });
      return row.id;
    }
    const existing = await client.validationRun.findUnique({
      where: { generatedPostId: input.generatedPostId },
      select: { id: true },
    });
    if (existing) {
      await client.validationRun.update({ where: { generatedPostId: input.generatedPostId }, data: base });
      return existing.id;
    }
    const row = await client.validationRun.create({ data: { ...base, generatedPostId: input.generatedPostId }, select: { id: true } });
    return row.id;
  } catch (e) {
    console.warn(`[validation] не удалось создать ValidationRun: ${(e as Error).message}`);
    return null;
  }
}

// Инкрементально обновляет analysis, checks и/или summary по id строки ValidationRun.
// P2025 (строку удалили во время прогона) глотаем — как recordPipelineRunCost.
export async function updateValidationRunPartial(
  id: string,
  patch: { analysis?: AnalysisEntry[]; checks?: CheckerEntry[]; summary?: ValidationSummary | null },
  deps: PersistValidationDeps = {},
): Promise<void> {
  const data: Prisma.ValidationRunUpdateInput = {};
  if (patch.analysis !== undefined) data.analysis = patch.analysis as unknown as Prisma.InputJsonValue;
  if (patch.checks !== undefined) data.checks = patch.checks as unknown as Prisma.InputJsonValue;
  if (patch.summary !== undefined) {
    data.summary = (patch.summary ?? Prisma.JsonNull) as unknown as Prisma.InputJsonValue;
  }
  if (Object.keys(data).length === 0) return;

  const client = deps.client ?? prisma;
  try {
    await client.validationRun.update({
      where: { id },
      data,
    });
  } catch (e) {
    if (isMissingParentError(e)) return;
    console.warn(`[validation] не удалось обновить ValidationRun ${id}: ${(e as Error).message}`);
  }
}

// Один прогон валидации на generatedPostId (@unique): повтор с тем же inputHash пропускаем
// (идемпотентные перепрогоны), с другим — перезаписываем (текст изменился под тем же id).
export async function saveValidationRun(report: SaveValidationRunInput, deps: PersistValidationDeps = {}): Promise<string | null> {
  const client = deps.client ?? prisma;
  const hash = inputHash(report.inputText);
  const summaryData =
    report.summary !== undefined
      ? { summary: (report.summary ?? null) as unknown as Prisma.InputJsonValue }
      : {};
  const base = {
    pipelineRunId: report.pipelineRunId,
    targetKind: "generated",
    inputText: report.inputText,
    inputHash: hash,
    type: pillarToPostType(report.pillar),
    analysis: report.analysis as unknown as Prisma.InputJsonValue,
    checks: report.checks as unknown as Prisma.InputJsonValue,
    verdict: report.verdict,
    ...summaryData,
  };
  if (!report.generatedPostId) {
    const row = await client.validationRun.create({ data: { ...base, generatedPostId: null }, select: { id: true } });
    return row.id;
  }
  const existing = await client.validationRun.findUnique({
    where: { generatedPostId: report.generatedPostId },
    select: { id: true, inputHash: true, verdict: true },
  });
  if (existing && existing.inputHash === hash) {
    // Тот же текст, но финальный verdict ещё не записан (строка создана в начале прогона
    // и частично заполнялась инкрементально) — дописываем финальные analysis/checks/verdict/summary.
    if (existing.verdict === null) {
      await client.validationRun.update({
        where: { generatedPostId: report.generatedPostId },
        data: {
          analysis: report.analysis as unknown as Prisma.InputJsonValue,
          checks: report.checks as unknown as Prisma.InputJsonValue,
          verdict: report.verdict,
          ...summaryData,
        },
      });
      return existing.id;
    }
    console.log(`[validation] ValidationRun ${existing.id} уже есть для этого текста — пропускаю повтор`);
    return existing.id;
  }
  if (existing) {
    await client.validationRun.update({ where: { generatedPostId: report.generatedPostId }, data: base });
    return existing.id;
  }
  const row = await client.validationRun.create({ data: { ...base, generatedPostId: report.generatedPostId }, select: { id: true } });
  return row.id;
}

export interface UpsertBestPassportInput {
  chunkId: string;
  inputText: string;
  passport: TextPassport;
  llmModel: string | null;
  llmPromptVersion: string | null;
}

export type BestPassportClient = Pick<typeof prisma, "bestPassport">;

// Upsert паспорта BEST: passports — массив истории версий промпта (дописываем запись);
// тот же promptVersion перезаписывает последнюю запись, новый — добавляет.
export async function upsertBestPassport(input: UpsertBestPassportInput, deps: { client?: BestPassportClient } = {}): Promise<void> {
  const client = deps.client ?? prisma;
  const hash = inputHash(input.inputText);
  const existing = await client.bestPassport.findUnique({ where: { chunkId: input.chunkId }, select: { passports: true } });
  const prev = Array.isArray(existing?.passports) ? (existing!.passports as Array<Record<string, unknown>>) : [];
  const entry = { round: 1, promptVersion: input.llmPromptVersion, passport: input.passport } as unknown as Record<string, unknown>;
  const last = prev[prev.length - 1];
  const passports = last && last.promptVersion === input.llmPromptVersion ? [...prev.slice(0, -1), entry] : [...prev, entry];
  await client.bestPassport.upsert({
    where: { chunkId: input.chunkId },
    create: {
      chunkId: input.chunkId,
      text: input.inputText,
      inputHash: hash,
      passports: passports as unknown as Prisma.InputJsonValue,
      llmModel: input.llmModel,
      llmPromptVersion: input.llmPromptVersion,
      llmProcessedAt: new Date(),
    },
    update: {
      text: input.inputText,
      inputHash: hash,
      passports: passports as unknown as Prisma.InputJsonValue,
      llmModel: input.llmModel,
      llmPromptVersion: input.llmPromptVersion,
      llmProcessedAt: new Date(),
    },
  });
}
