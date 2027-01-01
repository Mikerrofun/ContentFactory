// Запись результата перегенерации в таблицу RegenerationRun.
import { prisma } from "@/db/prisma";
import { Prisma } from "@/generated/prisma/client";
import { pillarToPostType } from "@/features/generation/BodyGeneration/lib/persist-generation";
import { isMissingParentError } from "@/features/pipeline/lib/prisma-errors";
import type { PersistRegenerationInput } from "../types/regeneration.types";

export type RegenerationRunClient = Pick<typeof prisma, "regenerationRun">;

export async function saveRegenerationRun(
  record: PersistRegenerationInput,
  deps: { client?: RegenerationRunClient } = {},
): Promise<string | null> {
  const client = deps.client ?? prisma;
  try {
    const row = await client.regenerationRun.create({
      data: {
        pipelineRunId: record.pipelineRunId,
        type: pillarToPostType(record.pillar),
        status: record.status,
        mode: record.mode,
        usedFullBundle: record.usedFullBundle,
        oldText: record.oldText,
        regeneratedText: record.regeneratedText,
        diff: record.diff ? (record.diff as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        inputIssues: record.inputIssues as unknown as Prisma.InputJsonValue,
        fixes: record.fixes != null ? (record.fixes as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        bestExampleIds:
          record.bestExampleIds.length > 0
            ? (record.bestExampleIds as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
        model: record.model,
        promptVersion: record.promptVersion,
      },
      select: { id: true },
    });
    return row.id;
  } catch (e) {
    if (isMissingParentError(e)) {
      console.warn(
        `[regeneration] PipelineRun ${record.pipelineRunId ?? "—"} не найден — пропускаю запись RegenerationRun`,
      );
      return null;
    }
    console.warn(`[regeneration] не удалось сохранить RegenerationRun: ${(e as Error).message}`);
    return null;
  }
}
