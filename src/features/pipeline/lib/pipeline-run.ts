// Корень прогона: create/status/costs (атомарный JSONB-merge в едином контракте StepCostsMap).
import { prisma } from "@/db/prisma";
import { withDbRetry } from "@/shared/lib/net/db-retry";
import { Prisma } from "@/generated/prisma/client";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import { pillarToPostType } from "@/features/generation/BodyGeneration/lib/persist-generation";
import { computePromptConfigHash, type PromptSnapshot } from "@/shared/lib/prompt-cache";
import {
  flattenStepCosts,
  normalizeStepCostEntry,
  PIPELINE_COST_STEPS,
  type StepCostEntry,
} from "@/shared/lib/costs";
import type { PipelineStepError } from "@/shared/lib/step-errors";
import { isMissingParentError } from "./prisma-errors";
import type { CostStep } from "../events";

export type RunStatus = "pending" | "retrieved" | "evaluated" | "generated" | "failed";
export type RunSource = "dev" | "cron" | "calibration";

export interface CreateRunMeta {
  pillar: Pillar;
  anchorId: string;
  source?: RunSource;
  modelProfile?: string | null;
  promptSnapshot?: PromptSnapshot | null;
  promptConfigHash?: string | null;
}

export interface UpdateRunPatch {
  status?: RunStatus;
  error?: string | null;
  topic?: string | null;
  finalTitle?: string | null;
  finalBody?: string | null;
  stepErrors?: PipelineStepError[] | null;
  durationMs?: number | null;
  finishedAt?: Date | null;
}

export async function createPipelineRun(meta: CreateRunMeta): Promise<string> {
  const promptConfigHash =
    meta.promptConfigHash ?? (meta.promptSnapshot ? computePromptConfigHash(meta.promptSnapshot) : null);
  const row = await prisma.pipelineRun.create({
    data: {
      type: pillarToPostType(meta.pillar),
      anchorId: meta.anchorId,
      source: meta.source ?? "dev",
      modelProfile: meta.modelProfile ?? null,
      promptSnapshot: meta.promptSnapshot
        ? (meta.promptSnapshot as unknown as Prisma.InputJsonValue)
        : Prisma.DbNull,
      promptConfigHash,
      status: "pending",
    },
    select: { id: true },
  });
  return row.id;
}

export type StepCosts = Partial<Record<CostStep, number>>;

// Строгий парсер PipelineRun.costs (7 собственных шагов пайплайна, только строгие StepCostEntry).
export function normalizeStepCosts(raw: unknown): StepCosts {
  return flattenStepCosts(raw, PIPELINE_COST_STEPS);
}

// Атомарный JSONB-merge стоимости шага в PipelineRun.costs (строгий контракт StepCostEntry).
export async function recordPipelineRunCost(id: string, step: CostStep, cost: StepCostEntry): Promise<void> {
  const entry = normalizeStepCostEntry(cost);
  if (!entry) return;
  try {
    const payload = JSON.stringify(entry);
    const affected = await withDbRetry(
      () =>
        prisma.$executeRaw(
          Prisma.sql`UPDATE "PipelineRun" SET costs = COALESCE(costs, '{}'::jsonb) || jsonb_build_object(${step}::text, ${payload}::jsonb), "updatedAt" = now() WHERE id = ${id}`,
        ),
      { label: `pipelineRun.recordCost:${step}` },
    );
    if (affected === 0) {
      console.warn(`[pipeline] PipelineRun ${id} не найден — пропускаю запись цены`);
    }
  } catch (e) {
    if (isMissingParentError(e)) {
      console.warn(`[pipeline] PipelineRun ${id} не найден — пропускаю запись цены`);
      return;
    }
    throw e;
  }
}

export async function updatePipelineRun(id: string, patch: UpdateRunPatch): Promise<void> {
  try {
    const { stepErrors, ...rest } = patch;
    const data: Prisma.PipelineRunUpdateInput = {
      ...rest,
      ...(stepErrors !== undefined
        ? {
            stepErrors:
              stepErrors && stepErrors.length > 0
                ? (stepErrors as unknown as Prisma.InputJsonValue)
                : Prisma.DbNull,
          }
        : {}),
      updatedAt: new Date(),
    };
    await prisma.pipelineRun.update({ where: { id }, data });
  } catch (e) {
    // Прогон удалён (пользователь снял карточку) — обновлять нечего, не роняем пайплайн.
    if (isMissingParentError(e)) {
      console.warn(`[pipeline] PipelineRun ${id} не найден — пропускаю update`);
      return;
    }
    throw e;
  }
}
