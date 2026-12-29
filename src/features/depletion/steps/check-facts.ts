// Шаг 5 Depletion: слепой LLM-чекер уровней (none | partial | full) для пар P1..Pn.
// В промпт передаются только текст поста и пары chunkFact ↔ postFact без текстов чанков и их ролей.
import { z } from "zod";
import { chatWithFallback } from "@/shared/lib/llm";
import { buildStepCostEntry, type StepCostEntry } from "@/shared/lib/costs";
import { extractJsonObject } from "@/shared/lib/extract-json";
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import type { ChatFn, ChatMessage } from "@/shared/lib/llm/types";
import { DEPLETION_MODEL_CASE, DEPLETION_TEMPERATURE } from "../config/depletion.config";
import { factVerdictKey } from "../lib/math";
import { loadFactCheckerPrompt } from "../lib/prompts";
import type { FactUsageLevel, ScoredFactCandidate, StepRunFailureInfo } from "../types/depletion.types";

const factCheckerSchema = z.object({
  results: z.array(
    z.object({
      id: z.string().min(1),
      level: z.enum(["none", "partial", "full"]),
    }),
  ),
});

export interface CheckFactsResult {
  verdicts: Map<string, FactUsageLevel>;
  costEntry: StepCostEntry;
}

export interface CheckFactsDeps {
  signal?: AbortSignal;
  chat?: ChatFn;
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
  const systemPrompt = await loadFactCheckerPrompt();

  const expectedIds = new Set(candidates.map((c) => c.pairId));
  const candidateByPairId = new Map(candidates.map((c) => [c.pairId, c]));
  const blindPairs = candidates.map((c) => ({
    id: c.pairId,
    chunkFact: c.chunkFact,
    postFact: c.bestPostFact,
  }));

  let totalCost = 0;
  let attempts = 0;
  let model: string | null = null;
  let usedFallback = false;
  let lastError = "неизвестная ошибка";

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
        "ПАРЫ ДЛЯ ПРОВЕРКИ (JSON):",
        JSON.stringify(blindPairs),
        "",
        `Верни СТРОГО JSON {"results": [{"id": "P1", "level": "none" | "partial" | "full"}]} для всех ${candidates.length} пар.`,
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
      attempt === 1
        ? baseMessages
        : [
            ...baseMessages,
            {
              role: "user",
              content: `Прошлый ответ не прошёл проверку: ${lastError}. Верни оценки ровно для всех id: ${[...expectedIds].join(", ")}.`,
            },
          ];

    let llm;
    try {
      llm = await chat(messages);
    } catch (err) {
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

    const byPairId = new Map<string, FactUsageLevel>();
    for (const row of checked.data.results) {
      if (expectedIds.has(row.id) && !byPairId.has(row.id)) {
        byPairId.set(row.id, row.level);
      }
    }

    const missing = [...expectedIds].filter((id) => !byPairId.has(id));
    if (missing.length > 0) {
      lastError = `пропущены id: ${missing.join(", ")}`;
      continue;
    }

    const verdicts = new Map<string, FactUsageLevel>();
    for (const [pairId, level] of byPairId) {
      const cand = candidateByPairId.get(pairId);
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
