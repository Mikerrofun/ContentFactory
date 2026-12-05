// Запись промптов/статуса в GeneratedPost: promptDraft (G1), prompt (G2), status (по шагам).
// DI-friendly (клиент можно подменить).
import { prisma } from "@/db/prisma";
import type { GeneratedPostStatus } from "../Generation/types/generation-flow.types";

export type GeneratedPostClient = Pick<typeof prisma, "generatedPost">;

export interface PersistPromptsDeps {
  client?: GeneratedPostClient;
}

export async function persistPrompts(
  generatedPostId: string,
  patch: { promptDraft?: string; prompt?: string; status?: GeneratedPostStatus },
  deps: PersistPromptsDeps = {},
): Promise<void> {
  const client = deps.client ?? prisma;
  await client.generatedPost.update({
    where: { id: generatedPostId },
    data: patch,
  });
}