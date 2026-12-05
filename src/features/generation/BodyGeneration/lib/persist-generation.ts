// Запись сырого поста в GeneratedPost + использованных промпт-файлов в PromptFileUsage.
// DI-friendly (клиент можно подменить).
import { prisma } from "@/db/prisma";
import type { GeneratedPostMeta, GenerationResult, Pillar, PostType } from "../types/generation.types";

export type GeneratedPostClient = Pick<typeof prisma, "generatedPost">;

export interface PersistDeps {
  client?: GeneratedPostClient;
}

export async function saveGeneratedPost(
  meta: GeneratedPostMeta,
  result: GenerationResult,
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
      title: result.title,
      body: result.body,
      model: result.model,
      fallback: result.fallback,
      promptFiles: {
        create: result.promptFiles.map((f) => ({ name: f.name, version: f.version })),
      },
    },
    select: { id: true },
  });
  return row.id;
}

// Создаёт GeneratedPost сразу с promptDraft (G1) + status=assembled.
// title/body/model — заглушки, заполняются в G7 (saveGenerationResult).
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

// Заполняет финальные поля GeneratedPost (G7): тело/заголовок/модель победителя + status.
export async function saveGenerationResult(
  generatedPostId: string,
  result: { title: string; body: string; model: string; fallback: boolean; status?: "done" | "failed" },
  deps: PersistDeps = {},
): Promise<void> {
  const client = deps.client ?? prisma;
  await client.generatedPost.update({
    where: { id: generatedPostId },
    data: {
      title: result.title,
      body: result.body,
      model: result.model,
      fallback: result.fallback,
      ...(result.status ? { status: result.status } : {}),
    },
  });
}

// Pillar (uppercase) → PostType (lowercase).
export function pillarToPostType(pillar: Pillar): PostType {
  return pillar.toLowerCase() as PostType;
}