import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { prisma } from "../../../../db/prisma";
import type { Prisma } from "../../../../generated/prisma/client";
import { CHUNKS_DIR } from "../../lib/fs";
import type { CaseFill, LlmChunkRow } from "./types";

// Чанки `case` с незаполненным facts (или все при --force).
// Пустой facts (null) = ещё не прогонялось, повторно не спрашиваем.
export async function getChunksMissing(force: boolean): Promise<LlmChunkRow[]> {
  const rows = await prisma.chunk.findMany({
    where: { type: "case" },
    select: { id: true, text: true, facts: true },
    orderBy: { id: "asc" },
  });
  return rows.filter((r) => force || r.facts === null).map((r) => ({ id: r.id, text: r.text }));
}

export async function updateCaseFields(
  chunkId: string,
  fill: CaseFill & { factEmbeddings: number[][] },
  meta: { model: string; version: string },
): Promise<void> {
  await prisma.chunk.update({
    where: { id: chunkId },
    data: {
      facts: fill.facts,
      factEmbeddings: fill.factEmbeddings as unknown as Prisma.InputJsonValue,
      fearClosed: fill.fearClosed,
      llmProcessedAt: new Date(),
      llmModel: meta.model,
      llmPromptVersion: meta.version,
    },
  });
}

// Дублируем facts/fearClosed в JSON-дерево (векторы фактов остаются только в БД).
export function patchCaseJson(chunkId: string, fill: CaseFill): void {
  const path = join(CHUNKS_DIR, "case", `${chunkId}.json`);
  const chunk = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  chunk.facts = fill.facts;
  chunk.fearClosed = fill.fearClosed;
  writeFileSync(path, JSON.stringify(chunk, null, 2) + "\n", "utf8");
}