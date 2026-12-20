// Запись результата этапа Punctuation в таблицу PunctuationRun (без дублирования полного текста).
import { prisma } from "@/db/prisma";
import { Prisma } from "@/generated/prisma/client";
import { pillarToPostType } from "@/features/generation/BodyGeneration/lib/persist-generation";
import { isMissingParentError } from "@/features/pipeline/lib/prisma-errors";
import type { PersistPunctuationInput } from "../types/punctuation.types";

export type PunctuationRunClient = Pick<typeof prisma, "punctuationRun">;

export async function savePunctuationRun(
  record: PersistPunctuationInput,
  deps: { client?: PunctuationRunClient } = {},
): Promise<string | null> {
  const client = deps.client ?? prisma;
  try {
    const row = await client.punctuationRun.create({
      data: {
        pipelineRunId: record.pipelineRunId,
        type: pillarToPostType(record.pillar),
        status: record.status,
        diff: record.diff ? (record.diff as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        errorCount: record.errorCount,
        score: record.score,
        durationMs: record.durationMs,
        model: record.model,
        promptVersion: record.promptVersion,
        cost: record.cost,
      },
      select: { id: true },
    });
    return row.id;
  } catch (e) {
    if (isMissingParentError(e)) {
      console.warn(
        `[punctuation] PipelineRun ${record.pipelineRunId ?? "—"} не найден — пропускаю запись PunctuationRun`,
      );
      return null;
    }
    console.warn(`[punctuation] не удалось сохранить PunctuationRun: ${(e as Error).message}`);
    return null;
  }
}
