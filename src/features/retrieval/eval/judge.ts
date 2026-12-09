// Judge бандла: сообщения → eval-llm → zod-валидация 4 оценок.
import type { ChatMessage } from "../../../scripts/chunking/lib/llm/types";
import { RETRY_DEFAULTS } from "../../../shared/lib/net/with-retry";
import { EVAL_RUN_TIMEOUT_MS, JUDGE_PROMPT_VERSION } from "./config";
import { evalChatJSONWithFallback, type EvalFallbackDeps } from "./llm";
import { judgeAnswerSchema, type JudgeAnswer, type JudgeResult, type Trace } from "./types";
import type { BundleResult } from "../types/retrieval.types";

const SYSTEM_PROMPT = [
  `Ты — строгий оценщик качества собранного контекст-бандла для генерации постов (версия промпта ${JUDGE_PROMPT_VERSION}).`,
  "Бандл строится вокруг ЯКОРЯ; остальные блоки — донора/эталон/факты/язык аудитории.",
  "Оцени бандл как ЕДИНОЕ ЦЕЛОЕ + контекст стадий (trace). Верни СТРОГО JSON с 4 целыми оценками 0–3 и reasoning по каждой.",
  "Шкалы (0–3, где 3 — лучше; для noise 3 = ЧИЩЕ, меньше лишнего/near-dup):",
  "- coherence: бандл как единое целое вокруг якоря, без противоречий и ухода в тему.",
  "- coverage: полнота слоёв обвязки (ядро/фактура + best + swipe + fact + audience): собрана/дырявая.",
  "- legibility: понятна ли структура ролей (якорь/донор/эталон не слиплись).",
  "- noise: лишнее/near-dup от MMR; ВЫШЕ БАЛЛ = ЧИЩЕ.",
  'Формат: {"coherence":0-3,"coverage":0-3,"legibility":0-3,"noise":0-3,"reasoning":{"coherence":"...","coverage":"...","legibility":"...","noise":"..."}}',
].join("\n");


function renderTrace(trace: Trace | null): string {
  if (!trace || trace.length === 0) return "(trace отсутствует)";
  return trace
    .map((s) => {
      const items = s.items.map((i) => `${i.id}:${i.type}:${i.score.toFixed(3)}`).join(", ");
      return `- ${s.stage} [${s.items.length}]: ${items || "—"}`;
    })
    .join("\n");
}

export function buildJudgeMessages(result: BundleResult, trace: Trace | null): ChatMessage[] {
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
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}

export type JudgeDeps = EvalFallbackDeps;

// Повтор держит только валидацию схемы; сеть ретраит внутри evalChatJSONWithFallback.
export async function judgeBundle(
  result: BundleResult,
  trace: Trace | null,
  deps: JudgeDeps = {},
): Promise<JudgeResult> {
  const base = buildJudgeMessages(result, trace);
  let lastError = "неизвестная ошибка";
  let totalCost = 0;


  const runAbort = new AbortController();
  const timer = setTimeout(() => runAbort.abort(), EVAL_RUN_TIMEOUT_MS);
  const signal = runAbort.signal;

  try {
    for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {

      const messages: ChatMessage[] =
        attempt === 1
          ? base
          : [...base, { role: "user", content: `Прошлый ответ не прошёл схему: ${lastError}. Верни СТРОГО JSON по формату.` }];

      try {
        const { data, model, fallback, cost } = await evalChatJSONWithFallback(messages, { signal }, deps);
        totalCost += cost;
        const checked = judgeAnswerSchema.safeParse(data);
        if (checked.success) {
          const answer: JudgeAnswer = checked.data;
          return { answer, model, fallback, cost: totalCost };
        }
        lastError = checked.error.message;
      } catch (e) {
        lastError = (e as Error).message;
      }
    }
    // Частичная цена попыток — на ошибке (err.cost), иначе evalRetrieve её потеряет.
    const err = new Error(`невалидный ответ после ${RETRY_DEFAULTS.validateAttempts} попыток: ${lastError}`) as Error & {
      cost?: number;
    };
    err.cost = totalCost;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}