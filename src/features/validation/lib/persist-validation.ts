// Персист валидации: строка ValidationRun создаётся в начале прогона (analysis/checks/costs пишутся по ходу),
// в конце дописываются финальные analysis/checks/verdict/summary/durationMs/error/stepErrors; плюс upsert BestPassport.
// ValidationRun полностью автономен (costs/durationMs/error/stepErrors живут здесь, без дублирования в PipelineRun).
import { createHash } from "node:crypto";
import { prisma } from "@/db/prisma";
import { withDbRetry } from "@/shared/lib/net/db-retry";
import { Prisma } from "@/generated/prisma/client";
import { pillarToPostType } from "@/features/generation/BodyGeneration/lib/persist-generation";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import { isMissingParentError } from "@/features/pipeline/lib/prisma-errors";
import type { ValidationStepId } from "@/features/pipeline/events";
import { normalizeStepCostEntry, type StepCostEntry, type StepCostsMap } from "@/shared/lib/costs";
import type { ValidationStepError } from "@/shared/lib/step-errors";
import type { TextPassport } from "../Validation/steps/analyst/types";
import type { CheckerEntry } from "../Validation/steps/checkers/types";
import type { ValidationVerdict } from "../Validation/steps/checkers/verdict";
import type { ValidationSummary } from "../Validation/steps/synthesizer/types";
import type { AnalysisEntry, ValidationTargetKind } from "../Validation/types/validation-flow.types";

export function inputHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

// Цена синтезатора живёт только в ValidationRun.costs.synthesizer; из JSON summary при записи в БД убираем дубль.
function summaryForDb(summary: ValidationSummary | null): Prisma.InputJsonValue {
  if (!summary) return Prisma.JsonNull as unknown as Prisma.InputJsonValue;
  const { cost: _cost, goodCost: _goodCost, ...rest } = summary;
  void _cost;
  void _goodCost;
  return rest as unknown as Prisma.InputJsonValue;
}

export interface SaveValidationRunInput {
  validationRunId?: string | null;
  generatedPostId: string | null;
  pipelineRunId: string | null;
  postId?: string | null;
  targetKind?: ValidationTargetKind;
  pillar: Pillar;
  inputText: string;
  analysis: AnalysisEntry[];
  checks: CheckerEntry[];
  verdict: ValidationVerdict | null;
  summary?: ValidationSummary | null;
  costs?: StepCostsMap<ValidationStepId> | null;
  durationMs?: number | null;
  error?: string | null;
  stepErrors?: ValidationStepError[] | null;
}

export type ValidationRunClient = Pick<typeof prisma, "validationRun">;

export interface PersistValidationDeps {
  client?: ValidationRunClient;
}

export interface StartValidationRunInput {
  generatedPostId: string | null;
  pipelineRunId: string | null;
  postId?: string | null;
  targetKind?: ValidationTargetKind;
  pillar: Pillar;
  inputText: string;
}

export async function startValidationRun(
  input: StartValidationRunInput,
  deps: PersistValidationDeps = {},
): Promise<string | null> {
  const client = deps.client ?? prisma;
  const base = {
    pipelineRunId: input.pipelineRunId,
    postId: input.postId ?? null,
    targetKind: input.targetKind ?? ("generated" as const),
    inputText: input.inputText,
    inputHash: inputHash(input.inputText),
    type: pillarToPostType(input.pillar),
    analysis: [] as unknown as Prisma.InputJsonValue,
    checks: [] as unknown as Prisma.InputJsonValue,
    verdict: null,
    summary: Prisma.JsonNull,
    costs: {} as Prisma.InputJsonValue,
    durationMs: null,
    error: null,
    stepErrors: Prisma.DbNull,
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

// Атомарный JSONB-merge подэтапа в ValidationRun.costs (безопасно при параллельном Promise.all 5 чекеров:
// завершение одного чекера не затирает стоимость другого и сохраняется даже при падении соседнего).
export async function recordValidationRunCost(
  id: string,
  subStep: ValidationStepId,
  entry: StepCostEntry,
): Promise<void> {
  const normalized = normalizeStepCostEntry(entry);
  if (!normalized) return;
  try {
    const jsonPayload = JSON.stringify(normalized);
    await withDbRetry(
      () =>
        prisma.$executeRaw(
          Prisma.sql`UPDATE "ValidationRun" SET costs = COALESCE(costs, '{}'::jsonb) || jsonb_build_object(${subStep}::text, ${jsonPayload}::jsonb), "updatedAt" = now() WHERE id = ${id}`,
        ),
      { label: `validationRun.recordCost:${subStep}` },
    );
  } catch (e) {
    if (isMissingParentError(e)) return;
    console.warn(`[validation] не удалось записать стоимость подэтапа ${subStep} для ${id}: ${(e as Error).message}`);
  }
}

export async function updateValidationRunPartial(
  id: string,
  patch: {
    analysis?: AnalysisEntry[];
    checks?: CheckerEntry[];
    summary?: ValidationSummary | null;
    verdict?: ValidationVerdict | null;
    durationMs?: number | null;
    error?: string | null;
    stepErrors?: ValidationStepError[] | null;
  },
  deps: PersistValidationDeps = {},
): Promise<void> {
  const data: Prisma.ValidationRunUpdateInput = {};
  if (patch.analysis !== undefined) data.analysis = patch.analysis as unknown as Prisma.InputJsonValue;
  if (patch.checks !== undefined) data.checks = patch.checks as unknown as Prisma.InputJsonValue;
  if (patch.summary !== undefined) {
    data.summary = summaryForDb(patch.summary);
  }
  if (patch.verdict !== undefined) data.verdict = patch.verdict;
  if (patch.durationMs !== undefined) data.durationMs = patch.durationMs;
  if (patch.error !== undefined) data.error = patch.error;
  if (patch.stepErrors !== undefined) {
    data.stepErrors =
      patch.stepErrors && patch.stepErrors.length > 0
        ? (patch.stepErrors as unknown as Prisma.InputJsonValue)
        : Prisma.DbNull;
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

export async function saveValidationRun(report: SaveValidationRunInput, deps: PersistValidationDeps = {}): Promise<string | null> {
  const client = deps.client ?? prisma;
  const hash = inputHash(report.inputText);
  const summaryData =
    report.summary !== undefined
      ? { summary: summaryForDb(report.summary) }
      : {};
  const metaData = {
    ...(report.costs !== undefined && report.costs !== null
      ? { costs: report.costs as unknown as Prisma.InputJsonValue }
      : {}),
    ...(report.durationMs !== undefined ? { durationMs: report.durationMs } : {}),
    ...(report.error !== undefined ? { error: report.error } : {}),
    ...(report.stepErrors !== undefined
      ? {
          stepErrors:
            report.stepErrors && report.stepErrors.length > 0
              ? (report.stepErrors as unknown as Prisma.InputJsonValue)
              : Prisma.DbNull,
        }
      : {}),
  };
  const base = {
    pipelineRunId: report.pipelineRunId,
    postId: report.postId ?? null,
    targetKind: report.targetKind ?? ("generated" as const),
    inputText: report.inputText,
    inputHash: hash,
    type: pillarToPostType(report.pillar),
    analysis: report.analysis as unknown as Prisma.InputJsonValue,
    checks: report.checks as unknown as Prisma.InputJsonValue,
    verdict: report.verdict,
    ...summaryData,
    ...metaData,
  };
  if (!report.generatedPostId) {
    // Без generatedPostId (напр. targetKind="regenerated") дописываем в строку из startValidationRun,
    // иначе финализация создаёт дубль и оставляет первую строку с verdict=null.
    if (report.validationRunId) {
      await client.validationRun.update({
        where: { id: report.validationRunId },
        data: {
          analysis: report.analysis as unknown as Prisma.InputJsonValue,
          checks: report.checks as unknown as Prisma.InputJsonValue,
          verdict: report.verdict,
          ...summaryData,
          ...metaData,
        },
      });
      return report.validationRunId;
    }
    const row = await client.validationRun.create({ data: { ...base, generatedPostId: null }, select: { id: true } });
    return row.id;
  }
  const existing = await client.validationRun.findUnique({
    where: { generatedPostId: report.generatedPostId },
    select: { id: true, inputHash: true, verdict: true },
  });
  if (existing && existing.inputHash === hash) {
    if (existing.verdict === null) {
      await client.validationRun.update({
        where: { generatedPostId: report.generatedPostId },
        data: {
          analysis: report.analysis as unknown as Prisma.InputJsonValue,
          checks: report.checks as unknown as Prisma.InputJsonValue,
          verdict: report.verdict,
          ...summaryData,
          ...metaData,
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
