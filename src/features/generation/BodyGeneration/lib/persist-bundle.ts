// Запись собранного бандла в RetrievalBundle (раньше в БД не писался).
// DI-friendly: в тестах подменяется.
import { prisma } from "@/db/prisma";
import type { BundleResult } from "@/features/retrieval";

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
}