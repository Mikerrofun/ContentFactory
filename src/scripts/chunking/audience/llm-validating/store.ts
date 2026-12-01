import { prisma } from "../../../../db/prisma";
import type { AudienceEmotion } from "../../lib/types";
import type { LlmChunkRow } from "./types";

// Все чанки audience с незаполненным fearType (или все при --force).
// Теперь llm:validate проставляет и emotion, и fearType — берём все audience.
export async function getChunksMissing(force: boolean): Promise<LlmChunkRow[]> {
  const rows = await prisma.chunk.findMany({
    where: { type: "audience" },
    select: { id: true, text: true, fearType: true },
    orderBy: { id: "asc" },
  });
  return rows.filter((r) => force || r.fearType === null).map((r) => ({ id: r.id, text: r.text }));
}

export async function updateAudienceMeta(
  chunkId: string,
  meta: { emotion: AudienceEmotion; fearType: number | null },
  llm: { model: string; version: string },
): Promise<void> {
  await prisma.chunk.update({
    where: { id: chunkId },
    data: {
      emotion: meta.emotion,
      fearType: meta.fearType,
      llmProcessedAt: new Date(),
      llmModel: llm.model,
      llmPromptVersion: llm.version,
    },
  });
}