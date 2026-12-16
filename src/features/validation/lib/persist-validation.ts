// Персист валидации: строка ValidationRun создаётся в начале прогона (progress пишется по ходу),
// в конце дописываются analysis/checks/verdict + финальный progress; плюс upsert BestPassport.
// Метрики живут внутри JSON паспорта (schema.md §2.1) — отдельных скалярных колонок нет.
import { createHash } from "node:crypto";
import { prisma } from "@/db/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { pillarToPostType } from "@/features/generation/BodyGeneration/lib/persist-generation";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type { ValidationStepId } from "@/features/pipeline/events";
import { isMissingParentError } from "@/features/pipeline/lib/prisma-errors";
import type { TextPassport } from "../Validation/steps/analyst/types";
import type { CheckerEntry } from "../Validation/steps/checkers/types";
import type { ValidationVerdict } from "../Validation/steps/checkers/verdict";
import type { ValidationSummary } from "../Validation/steps/synthesizer/types";

export function inputHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export type ValidationProgressStatus = "pending" | "active" | "done" | "error";

// Один подэтап в снимке ValidationRun.progress: статус + мета и результат, как только готов.
export interface ValidationStepProgress {
  status: ValidationProgressStatus;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  model?: string | null;
  cost?: number | null;
  promptVersion?: string | null;
  passport?: TextPassport | null; // только analyst
  check?: CheckerEntry | null; // только чекеры
}

export type ValidationProgress = Record<ValidationStepId, ValidationStepProgress>;

export const VALIDATION_PROGRESS_STEPS: ValidationStepId[] = [
  "analyst",
  "groundedness",
  "compliance",
  "voice_tone",
  "ai_tells",
  "structure",
  "synthesizer",
];

export function initialValidationProgress(): ValidationProgress {
  const out = {} as ValidationProgress;
  for (const step of VALIDATION_PROGRESS_STEPS) out[step] = { status: "pending" };
  return out;
}

export interface SaveValidationRunInput {
  generatedPostId: string | null;
  pipelineRunId: string | null;
  pillar: Pillar;
  inputText: string;
  analysis: Array<{ round: number; model: string; cost: number; promptVersion: string; passport: TextPassport }>;
  // Заключения субагентов-чекеров раунда (groundedness и будущие). Метрики агента код не
  // досчитывает: метрика прогона — score; производные числа позже посчитает код из issues.
  checks: CheckerEntry[];
  // Вердикт считает код по score/severity уцелевших чекеров (steps/checkers/verdict.ts).
  verdict: ValidationVerdict | null;
  // Сводка синтезатора по всем чекерам раунда (ValidationRun.summary).
  summary?: ValidationSummary | null;
  // Финальный снимок прогресса подэтапов (все done/error); undefined — колонку не трогаем.
  progress?: ValidationProgress | null;
}

export type ValidationRunClient = Pick<typeof prisma, "validationRun">;

export interface PersistValidationDeps {
  client?: ValidationRunClient;
}

export interface StartValidationRunProgressInput {
  generatedPostId: string | null;
  pipelineRunId: string | null;
  pillar: Pillar;
  inputText: string;
}

// Создаёт (или переиспользует) строку ValidationRun в начале валидации: analysis/checks пустые,
// progress — стартовый снимок (все шесть подэтапов pending). Повторный прогон того же
// generatedPostId сбрасывает строку под новый прогон. При ошибке БД — null: наблюдаемость
// не должна ронять валидацию.
export async function startValidationRunProgress(
  input: StartValidationRunProgressInput,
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
    progress: initialValidationProgress() as unknown as Prisma.InputJsonValue,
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
    console.warn(`[validation] не удалось создать ValidationRun для progress: ${(e as Error).message}`);
    return null;
  }
}

// Обновляет только колонку progress (снимок целиком собирается в runValidation в памяти).
// P2025 (строку удалили во время прогона) глотаем — как recordPipelineRunCost.
export async function updateValidationRunProgress(
  id: string,
  progress: ValidationProgress,
  deps: PersistValidationDeps = {},
): Promise<void> {
  const client = deps.client ?? prisma;
  try {
    await client.validationRun.update({
      where: { id },
      data: { progress: progress as unknown as Prisma.InputJsonValue },
    });
  } catch (e) {
    if (isMissingParentError(e)) return;
    console.warn(`[validation] не удалось записать progress ValidationRun ${id}: ${(e as Error).message}`);
  }
}

// Один прогон валидации на generatedPostId (@unique): повтор с тем же inputHash пропускаем
// (идемпотентные перепрогоны), с другим — перезаписываем (текст изменился под тем же id).
export async function saveValidationRun(report: SaveValidationRunInput, deps: PersistValidationDeps = {}): Promise<string | null> {
  const client = deps.client ?? prisma;
  const hash = inputHash(report.inputText);
  const progressData = report.progress ? { progress: report.progress as unknown as Prisma.InputJsonValue } : {};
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
    ...progressData,
  };
  if (!report.generatedPostId) {
    const row = await client.validationRun.create({ data: { ...base, generatedPostId: null }, select: { id: true } });
    return row.id;
  }
  const existing = await client.validationRun.findUnique({
    where: { generatedPostId: report.generatedPostId },
    select: { id: true, inputHash: true, checks: true },
  });
  if (existing && existing.inputHash === hash) {
    // Тот же текст, но чеки ещё не записаны (строка создана в начале прогона) — дописываем
    // analysis/checks/verdict и финальный progress одним update.
    const prevChecks = Array.isArray(existing.checks) ? (existing.checks as unknown[]) : [];
    if (prevChecks.length === 0 && report.checks.length > 0) {
      await client.validationRun.update({
        where: { generatedPostId: report.generatedPostId },
        data: {
          analysis: report.analysis as unknown as Prisma.InputJsonValue,
          checks: report.checks as unknown as Prisma.InputJsonValue,
          verdict: report.verdict,
          ...summaryData,
          ...progressData,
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
      inputHash: hash,
      passports: passports as unknown as Prisma.InputJsonValue,
      llmModel: input.llmModel,
      llmPromptVersion: input.llmPromptVersion,
      llmProcessedAt: new Date(),
    },
    update: {
      inputHash: hash,
      passports: passports as unknown as Prisma.InputJsonValue,
      llmModel: input.llmModel,
      llmPromptVersion: input.llmPromptVersion,
      llmProcessedAt: new Date(),
    },
  });
}
