// Типы ответа LLM для `knowledge` (facts / topic / pillars) — в файле типов, не в логике.

// Ожидаемая схема ответа LLM для `knowledge` (что просим у модели).
export interface KnowledgeLLMAnswer {
  facts: string[];
  topic: string | null;
  pillars: string[];
}

export interface KnowledgeFill {
  facts: string[];
  topic: string | null;
  pillars: string[];
}

export type KnowledgeValidation = { ok: true; value: KnowledgeFill } | { ok: false; error: string };

// Строка-чанк для LLM-прогона (id + текст).
export interface LlmChunkRow {
  id: string;
  text: string;
}

export interface KnowledgeRunOptions {
  apply: boolean;
  force: boolean;
  probe?: number;
  limit?: number;
  pillarsOnly?: boolean; // дозаполнить только pillar (facts/topic/embeddings не трогаем)
}

export interface KnowledgeRunResult {
  total: number;
  filled: number;
  skipped: number;
  failed: number;
  failedIds: string[];
  models: Record<string, number>;
  dryRun: boolean;
}

export type FillOutcome = { ok: true; value: KnowledgeFill; model: string } | { ok: false; error: string };