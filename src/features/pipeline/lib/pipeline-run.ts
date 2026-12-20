// Корень прогона: create/status/costs.
import { prisma } from "@/db/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import { pillarToPostType } from "@/features/generation/BodyGeneration/lib/persist-generation";
import { isMissingParentError } from "./prisma-errors";
import type { CostStep } from "../events";

export type RunStatus = "pending" | "retrieved" | "evaluated" | "generated" | "failed";

export interface CreateRunMeta {
  pillar: Pillar;
  anchorId: string;
}

export interface UpdateRunPatch {
  status?: RunStatus;
  error?: string | null;
  topic?: string | null;
  format?: string | null;
}


export async function createPipelineRun(meta: CreateRunMeta): Promise<string> {
  const row = await prisma.pipelineRun.create({
    data: {
      type: pillarToPostType(meta.pillar),
      anchorId: meta.anchorId,
      status: "pending",
    },
    select: { id: true },
  });
  return row.id;
}

export type StepCosts = Partial<Record<CostStep, number>>;

const COST_STEPS: readonly CostStep[] = ["eval", "cleaned", "drafts", "judge", "validation", "regeneration", "punctuation", "title"];

export function normalizeStepCosts(raw: unknown): StepCosts {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: StepCosts = {};
  for (const step of COST_STEPS) {
    const v = (raw as Record<string, unknown>)[step];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) out[step] = v;
  }
  return out;
}

// Merge шага в costs. Шаги последовательны — read-modify-write безопасен без транзакции.
export async function recordPipelineRunCost(id: string, step: CostStep, cost: number): Promise<void> {
  if (!Number.isFinite(cost) || cost < 0) return;
  try {
    const row = await prisma.pipelineRun.findUnique({ where: { id }, select: { costs: true } });
    if (!row) {
      console.warn(`[pipeline] PipelineRun ${id} не найден — пропускаю запись цены`);
      return;
    }
    const next: StepCosts = { ...normalizeStepCosts(row.costs), [step]: cost };
    await prisma.pipelineRun.update({
      where: { id },
      data: { costs: next as Prisma.InputJsonValue, updatedAt: new Date() },
    });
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
    await prisma.pipelineRun.update({
      where: { id },
      data: { ...patch, updatedAt: new Date() },
    });
  } catch (e) {
    // Прогон удалён (пользователь снял карточку) — обновлять нечего, не роняем пайплайн.
    if (isMissingParentError(e)) {
      console.warn(`[pipeline] PipelineRun ${id} не найден — пропускаю update`);
      return;
    }
    throw e;
  }
}
