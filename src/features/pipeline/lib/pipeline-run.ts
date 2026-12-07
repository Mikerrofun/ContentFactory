// Запись PipelineRun (корень прогона) и обновление его статуса/полей.
// DI-friendly: в тестах подменяется.
import { prisma } from "@/db/prisma";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import { pillarToPostType } from "@/features/generation/BodyGeneration/lib/persist-generation";
import { isMissingParentError } from "./prisma-errors";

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

// Создаёт корневую запись прогона (status=pending) в начале пайплайна.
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

// Обновляет статус/поля прогона по шагам.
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
