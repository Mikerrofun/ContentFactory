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

// Pillar (uppercase) → PostType (lowercase).
export function pillarToPostType(pillar: Pillar): PostType {
  return pillar.toLowerCase() as PostType;
}