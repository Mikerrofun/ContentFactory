// Реэкспорт транспортных типов из общего клиента src/shared/lib/embed/.
export type { EmbedBatchOptions, EmbedBatchResult, EmbedRequest, EmbedUsage } from "../../../../shared/lib/embed";

export interface EmbedResult {
  chunkId: string;
  vector: number[];
  hash: string;
  model: string;
  dims: number;
}

export interface EmbeddingRow {
  id: string;
  text: string;
  embeddingHash: string | null;
}

export interface EmbedRunOptions {
  type: string;
  apply: boolean;
  batchSize: number;
  limit?: number;
}
