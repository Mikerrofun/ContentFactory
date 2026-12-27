// Judge бандла: сообщения → eval-llm → zod-валидация 4 оценок.
import type { ChatMessage } from "../../../scripts/chunking/lib/llm/types";
import { RETRY_DEFAULTS } from "../../../shared/lib/net/with-retry";
import { getValidationFile } from "../../../shared/lib/prompt-cache";
import { EVAL_JUDGE_PROMPT_FILE, EVAL_RUN_TIMEOUT_MS, JUDGE_PROMPT_VERSION } from "./config";
import { evalChatJSONWithFallback, type EvalFallbackDeps } from "./llm";
import { judgeAnswerSchema, type JudgeAnswer, type JudgeResult, type Trace } from "./types";
import type { BundleResult } from "../types/retrieval.types";

export async function loadEvalJudgeSystemPrompt(): Promise<string> {
  const row = await getValidationFile(EVAL_JUDGE_PROMPT_FILE);
  if (!row) {
    throw new Error(`Промпт ${EVAL_JUDGE_PROMPT_FILE} не найден в БД (ValidationFiles)`);
  }
  return row.text.replaceAll("{{promptVersion}}", JUDGE_PROMPT_VERSION).trim();
}


function renderTrace(trace: Trace | null): string {
  if (!trace || trace.length === 0) return "(trace отсутствует)";
  return trace
    .map((s) => {
      const items = s.items.map((i) => `${i.id}:${i.type}:${i.score.toFixed(3)}`).join(", ");
      return `- ${s.stage} [${s.items.length}]: ${items || "—"}`;
    })
    .join("\n");
}

export function buildJudgeMessages(result: BundleResult, trace: Trace | null, systemPrompt: string): ChatMessage[] {
  const user = [
    `ЯКОРЬ: ${result.anchor.id} (${result.anchor.profile.type})`,
    "COMPOSITION: " + JSON.stringify(result.composition),
    "COUNTERS: " + JSON.stringify(result.counters),
    "PROXY: " + JSON.stringify(result.proxy),
    `TRUNCATED: ${result.truncated}`,
    "TRACE:\n" + renderTrace(trace),
    "КОНТЕКСТ (бандл):\n" + result.context,
  ].join("\n");
  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: user },
  ];
}

export type JudgeDeps = EvalFallbackDeps & {
  loadSystemPrompt?: () => Promise<string>;
};

// Повтор держит только валидацию схемы; сеть ретраит внутри evalChatJSONWithFallback.
export async function judgeBundle(
  result: BundleResult,
  trace: Trace | null,
  deps: JudgeDeps = {},
): Promise<JudgeResult> {
  const systemPrompt = await (deps.loadSystemPrompt ?? loadEvalJudgeSystemPrompt)();
  const base = buildJudgeMessages(result, trace, systemPrompt);
  let lastError = "неизвестная ошибка";
  let totalCost = 0;
  let attempts = 0;
  let usedFallback = false;
  let lastModel: string | null = null;

  const runAbort = new AbortController();
  const timer = setTimeout(() => runAbort.abort(), EVAL_RUN_TIMEOUT_MS);
  const signal = runAbort.signal;

  try {
    for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
      attempts = attempt;
      const messages: ChatMessage[] =
        attempt === 1
          ? base
          : [...base, { role: "user", content: `Прошлый ответ не прошёл схему: ${lastError}. Верни СТРОГО JSON по формату.` }];

      try {
        const { data, model, fallback, cost, goodCost: callGoodCost } = await evalChatJSONWithFallback(
          messages,
          { signal },
          deps,
        );
        totalCost += cost;
        lastModel = model;
        if (fallback) usedFallback = true;
        const checked = judgeAnswerSchema.safeParse(data);
        if (checked.success) {
          const answer: JudgeAnswer = checked.data;
          const goodCost = Math.min(totalCost, Math.max(0, callGoodCost));
          const wastedCost = Math.max(0, totalCost - goodCost);
          return { answer, model, fallback: usedFallback, cost: totalCost, goodCost, wastedCost, attempts };
        }
        lastError = checked.error.message;
      } catch (e) {
        const errCost = typeof (e as { cost?: unknown }).cost === "number" ? (e as { cost: number }).cost : 0;
        totalCost += errCost;
        lastError = (e as Error).message;
      }
    }
    // Частичная цена попыток — на ошибке (err.cost), иначе evalRetrieve её потеряет.
    const err = new Error(`невалидный ответ после ${RETRY_DEFAULTS.validateAttempts} попыток: ${lastError}`) as Error & {
      cost?: number;
      attempts?: number;
      fallback?: boolean;
      model?: string | null;
    };
    err.cost = totalCost;
    err.attempts = attempts;
    err.fallback = usedFallback;
    err.model = lastModel;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}