// Запись GeneratedPost: создание с promptDraft (G1) и финальные поля (G7).
// DI-friendly (клиент можно подменить).
import { prisma } from "@/db/prisma";
import type { GeneratedPostMeta, Pillar, PostType } from "../types/generation.types";

export type GeneratedPostClient = Pick<typeof prisma, "generatedPost">;

export interface PersistDeps {
  client?: GeneratedPostClient;
}

// Создаёт GeneratedPost сразу с promptDraft (G1) + status=assembled.
// body/model заполняются в G7 (saveGenerationResult); title остаётся пустым до шага title после Regeneration.
export async function createGeneratedPost(
  meta: GeneratedPostMeta & { promptDraft?: string },
  deps: PersistDeps = {},
): Promise<string> {
  const client = deps.client ?? prisma;
  const row = await client.generatedPost.create({
    data: {
      pipelineRunId: meta.pipelineRunId ?? null,
      type: meta.type,
      anchorId: meta.anchorId,
      topic: meta.topic,
      format: meta.format,
      title: "",
      body: "",
      model: "",
      promptDraft: meta.promptDraft ?? null,
      status: "assembled",
    },
    select: { id: true },
  });
  return row.id;
}

// Заполняет поля тела GeneratedPost (G7); title дописывается отдельно в savePostTitle после Regeneration.
export async function saveGenerationResult(
  generatedPostId: string,
  result: { body: string; model: string; fallback: boolean; status?: "done" | "failed" },
  deps: PersistDeps = {},
): Promise<void> {
  const client = deps.client ?? prisma;
  await client.generatedPost.update({
    where: { id: generatedPostId },
    data: {
      body: result.body,
      model: result.model,
      fallback: result.fallback,
      ...(result.status ? { status: result.status } : {}),
    },
  });
}

// Дописывает сгенерированный заголовок в GeneratedPost после финального шага title.
export async function savePostTitle(
  generatedPostId: string,
  title: string,
  deps: PersistDeps = {},
): Promise<void> {
  const client = deps.client ?? prisma;
  await client.generatedPost.update({
    where: { id: generatedPostId },
    data: { title },
  });
}

// Pillar (uppercase) → PostType (lowercase).
export function pillarToPostType(pillar: Pillar): PostType {
  return pillar.toLowerCase() as PostType;
}