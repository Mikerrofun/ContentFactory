// Шаг 5 Depletion: слепой LLM-чекер уровней (none | partial | full) для пар P1..Pn.
// В промпт передаются текст поста и сгруппированные по обезличенным источникам S1..Sk пары
// (для case — с компактным entityPassport), без ролей anchor/donor и реальных ID чанков.
import { z } from "zod";
import type { CoreType } from "@/features/retrieval/types/retrieval.types";
import { chatWithFallback } from "@/shared/lib/llm";
import { buildStepCostEntry, type StepCostEntry } from "@/shared/lib/costs";
import { extractJsonObject } from "@/shared/lib/extract-json";
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import type { ChatFn, ChatMessage } from "@/shared/lib/llm/types";
import { DEPLETION_MODEL_CASE, DEPLETION_TEMPERATURE } from "../config/depletion.config";
import { factVerdictKey } from "../lib/math";
import { loadFactCheckerPrompt } from "../lib/prompts";
import type { FactUsageLevel, ScoredFactCandidate, StepRunFailureInfo } from "../types/depletion.types";

// Post-LLM Guard: нормализуем пробелы и регистр id/level до строгой проверки контракта.
const factCheckerSchema = z.object({
  results: z.array(
    z.object({
      id: z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string().min(1)),
      level: z.preprocess(
        (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
        z.enum(["none", "partial", "full"]),
      ),
    }),
  ),
});

interface BlindSourceGroup {
  sourceId: string;
  sourceType: CoreType;
  entityPassport?: string;
  pairs: Array<{
    id: string;
    chunkFact: string;
    postFact: string;
  }>;
}

interface GroupedPromptPayload {
  sources: BlindSourceGroup[];
  expectedIds: string[];
  expectedIdByLower: Map<string, string>;
  candidateByPromptId: Map<string, ScoredFactCandidate>;
}

function buildGroupedSources(candidates: readonly ScoredFactCandidate[]): GroupedPromptPayload {
  const byChunkId = new Map<
    string,
    {
      chunkId: string;
      sourceType: CoreType;
      entityPassport: string | null;
      candidates: ScoredFactCandidate[];
    }
  >();

  for (const cand of candidates) {
    let group = byChunkId.get(cand.chunkId);
    if (!group) {
      group = {
        chunkId: cand.chunkId,
        sourceType: cand.chunkType,
        entityPassport: cand.chunkType === "case" ? (cand.entityPassport?.trim() || null) : null,
        candidates: [],
      };
      byChunkId.set(cand.chunkId, group);
    }
    group.candidates.push(cand);
  }

  // Нейтральная сортировка по chunkId, чтобы S1 не коррелировал с ролью anchor/donor или max pairScore.
  const sortedGroups = [...byChunkId.values()].sort((a, b) => a.chunkId.localeCompare(b.chunkId));

  const sources: BlindSourceGroup[] = [];
  const expectedIds: string[] = [];
  const expectedIdByLower = new Map<string, string>();
  const candidateByPromptId = new Map<string, ScoredFactCandidate>();
  let nextPromptIndex = 1;

  for (let idx = 0; idx < sortedGroups.length; idx += 1) {
    const group = sortedGroups[idx];
    const pairs: BlindSourceGroup["pairs"] = [];

    // Локальная сквозная нумерация P1..Pn без разрывов по отсортированным группам S1..Sk.
    for (const cand of group.candidates) {
      const promptId = `P${nextPromptIndex}`;
      nextPromptIndex += 1;
      expectedIds.push(promptId);
      expectedIdByLower.set(promptId.toLowerCase(), promptId);
      candidateByPromptId.set(promptId, cand);
      pairs.push({
        id: promptId,
        chunkFact: cand.chunkFact,
        postFact: cand.bestPostFact,
      });
    }

    const out: BlindSourceGroup = {
      sourceId: `S${idx + 1}`,
      sourceType: group.sourceType,
      pairs,
    };
    if (group.sourceType === "case" && group.entityPassport) {
      out.entityPassport = group.entityPassport;
    }
    sources.push(out);
  }

  return { sources, expectedIds, expectedIdByLower, candidateByPromptId };
}

export interface CheckFactsResult {
  verdicts: Map<string, FactUsageLevel>;
  costEntry: StepCostEntry;
}

export interface CheckFactsDeps {
  signal?: AbortSignal;
  chat?: ChatFn;
  loadPrompt?: () => Promise<string>;
}

function attachStepFailureInfo(err: unknown, info: StepRunFailureInfo): Error {
  const wrapped = err instanceof Error ? err : new Error(String(err));
  (wrapped as Error & { depletionStepInfo?: StepRunFailureInfo }).depletionStepInfo = info;
  return wrapped;
}

export async function checkFactCandidates(
  finalBody: string,
  candidates: readonly ScoredFactCandidate[],
  deps: CheckFactsDeps = {},
): Promise<CheckFactsResult> {
  if (candidates.length === 0) {
    return {
      verdicts: new Map(),
      costEntry: buildStepCostEntry({
        totalCost: 0,
        goodCost: 0,
        attempts: 0,
        durationMs: 0,
      }),
    };
  }

  const startedAt = Date.now();
  const systemPrompt = await (deps.loadPrompt ?? loadFactCheckerPrompt)();

  const { sources, expectedIds, expectedIdByLower, candidateByPromptId } =
    buildGroupedSources(candidates);

  let totalCost = 0;
  let attempts = 0;
  let model: string | null = null;
  let usedFallback = false;
  let lastError = "неизвестная ошибка";
  let lastAssistantText: string | null = null;

  const addCost = (c: number) => {
    if (Number.isFinite(c) && c >= 0) totalCost += c;
  };

  const chat: ChatFn =
    deps.chat ??
    ((messages) =>
      chatWithFallback(messages, {
        case: DEPLETION_MODEL_CASE,
        temperature: DEPLETION_TEMPERATURE,
        responseFormat: { type: "json_object" },
        signal: deps.signal,
        onCost: addCost,
      }));

  const baseMessages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    {
      role: "user",
      content: [
        "ТЕКСТ ПОСТА:",
        finalBody,
        "",
        "ИСТОЧНИКИ И ПАРЫ ДЛЯ ПРОВЕРКИ (JSON):",
        JSON.stringify({ sources }),
        "",
        `Верни СТРОГО JSON {"results": [{"id": "P1", "level": "none" | "partial" | "full"}]} для КАЖДОГО из ${candidates.length} id из всех групп sources[].pairs[].`,
        'Все значения "level" пиши СТРОГО в нижнем регистре: "none", "partial" или "full".',
        `ОБЯЗАТЕЛЬНО включи ВСЕ пары, включая пары со статусом "level": "none" — пропуск "none"-пар запрещён (итого ровно ${candidates.length} объектов в results).`,
      ].join("\n"),
    },
  ];

  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    attempts = attempt;
    if (deps.signal?.aborted) {
      throw attachStepFailureInfo(new DOMException("Aborted", "AbortError"), {
        attempts,
        model,
        costEntry: buildStepCostEntry({
          totalCost,
          goodCost: 0,
          model,
          fallback: usedFallback,
          attempts,
          durationMs: Date.now() - startedAt,
        }),
      });
    }

    const messages: ChatMessage[] =
      attempt === 1 || lastAssistantText === null
        ? baseMessages
        : [
            ...baseMessages,
            { role: "assistant", content: lastAssistantText },
            {
              role: "user",
              content: `Прошлый ответ не прошёл проверку: ${lastError}. Верни строго JSON {"results": [...]} с "level" в нижнем регистре ("none" | "partial" | "full") ровно для всех ${expectedIds.length} id (включая все "none"): ${expectedIds.join(", ")}.`,
            },
          ];

    let llm;
    try {
      llm = await chat(messages);
    } catch (err) {
      lastAssistantText = null;
      lastError = (err as Error).message;
      if (deps.signal?.aborted || attempt >= RETRY_DEFAULTS.validateAttempts) {
        throw attachStepFailureInfo(err, {
          attempts,
          model,
          costEntry: buildStepCostEntry({
            totalCost,
            goodCost: 0,
            model,
            fallback: usedFallback,
            attempts,
            durationMs: Date.now() - startedAt,
          }),
        });
      }
      continue;
    }

    lastAssistantText = llm.text;
    if (deps.chat) addCost(llm.cost ?? 0);
    if (llm.model) model = llm.model;
    if (llm.fallback) usedFallback = true;

    const jsonText = extractJsonObject(llm.text);
    if (!jsonText) {
      lastError = "не найден JSON-объект в ответе";
      continue;
    }

    let parsedRaw: unknown;
    try {
      parsedRaw = JSON.parse(jsonText);
    } catch {
      lastError = "невалидный JSON";
      continue;
    }

    const checked = factCheckerSchema.safeParse(parsedRaw);
    if (!checked.success) {
      lastError = checked.error.message;
      continue;
    }

    const byPromptId = new Map<string, FactUsageLevel>();
    for (const row of checked.data.results) {
      const canonicalId = expectedIdByLower.get(row.id.toLowerCase());
      if (canonicalId && !byPromptId.has(canonicalId)) {
        byPromptId.set(canonicalId, row.level);
      }
    }

    const missing = expectedIds.filter((id) => !byPromptId.has(id));
    if (missing.length > 0) {
      lastError = `пропущены id: ${missing.join(", ")}`;
      continue;
    }

    const verdicts = new Map<string, FactUsageLevel>();
    for (const [promptId, level] of byPromptId) {
      const cand = candidateByPromptId.get(promptId);
      if (cand) {
        verdicts.set(factVerdictKey(cand.chunkId, cand.factIndex), level);
      }
    }

    return {
      verdicts,
      costEntry: buildStepCostEntry({
        totalCost,
        goodCost: llm.cost ?? 0,
        model,
        fallback: usedFallback,
        attempts,
        durationMs: Date.now() - startedAt,
      }),
    };
  }

  throw attachStepFailureInfo(
    new Error(`fact_judge: невалидный ответ после ${RETRY_DEFAULTS.validateAttempts} попыток: ${lastError}`),
    {
      attempts,
      model,
      costEntry: buildStepCostEntry({
        totalCost,
        goodCost: 0,
        model,
        fallback: usedFallback,
        attempts,
        durationMs: Date.now() - startedAt,
      }),
    },
  );
}
