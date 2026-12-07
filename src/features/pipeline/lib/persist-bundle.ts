// Запись собранного бандла в RetrievalBundle (раньше в БД не писался).
// DI-friendly: в тестах подменяется.
import { prisma } from "@/db/prisma";
import type { BundleResult } from "@/features/retrieval";
import { isMissingParentError } from "./prisma-errors";

export type SaveBundleClient = Pick<typeof prisma, "retrievalBundle">;

export interface SaveBundleDeps {
  client?: SaveBundleClient;
}

// Один бандл на прогон (pipelineRunId — PK/FK).
export async function saveRetrievalBundle(
  pipelineRunId: string,
  bundle: BundleResult,
  deps: SaveBundleDeps = {},
): Promise<void> {
  const client = deps.client ?? prisma;
  try {
    await client.retrievalBundle.create({
      data: {
        pipelineRunId,
        context: bundle.context,
        chunks: bundle.chunks as unknown as object,
        composition: bundle.composition as unknown as object,
        counters: bundle.counters as unknown as object,
        proxy: bundle.proxy as unknown as object,
        truncated: bundle.truncated,
        trace: (bundle.trace ?? undefined) as unknown as object | undefined,
      },
    });
  } catch (e) {
    // Прогон удалён (пользователь снял карточку) — FK-родителя нет, бандл сохранять некуда.
    if (isMissingParentError(e)) {
      console.warn(`[pipeline] PipelineRun ${pipelineRunId} не найден — бандл не сохранён`);
      return;
    }
    throw e;
  }
}
