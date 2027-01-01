// G5. Попарный шаг судьи (шаги 1–3) и условный тай-брейк на троих (шаг 4 при цикле 1:1:1).
// Прошлые ошибки (невалидный JSON) передаём в следующий user-message.
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import { extractJsonObject } from "@/shared/lib/extract-json";
import type { ChatFn, ChatMessage } from "../../../BodyGeneration/lib/chat-types";
import type { JudgeStepInput, JudgeStepRecord, JudgeTiebreakerInput } from "./types";

interface RawVerdict {
  justification?: string;
  winner?: string;
}

function parseVerdict(raw: string): { winner: string; justification: string } | null {
  const jsonText = extractJsonObject(raw);
  if (!jsonText) return null;
  try {
    const json = JSON.parse(jsonText) as RawVerdict;
    if (!json.winner || !json.justification) return null;
    return { winner: String(json.winner), justification: String(json.justification) };
  } catch {
    return null;
  }
}

// Строгая сверка winner с меткой одного из двух драфтов (ровно одна цифра: left.label или right.label).
// Любые лишние слова/сравнения (напр. «Драфт 1», «1 хуже 2», «left») отклоняются → retry.
export function resolveWinner(value: string, left: { label: string }, right: { label: string }): string | null {
  const v = value.trim();
  if (v === left.label) return left.label;
  if (v === right.label) return right.label;
  return null;
}

function draftBlock(label: string, text: string): string {
  return `<draft label="${label}">\n${text}\n</draft>`;
}

function buildMessages(input: JudgeStepInput, error: string | null): ChatMessage[] {
  const user = [
    input.rules,
    draftBlock(input.left.label, input.left.text),
    draftBlock(input.right.label, input.right.text),
    input.preferences ? `Предпочтения (самообучение):\n${input.preferences}` : "",
    error
      ? `Прошлая попытка невалидна: ${error}\nВерни строго JSON {"justification":"...","winner":"${input.left.label}" или "${input.right.label}"} — сначала разбор, в последнем поле winner укажи ровно одну цифру без слов и пояснений.`
      : `Верни строго JSON {"justification":"обоснование","winner":"${input.left.label}" или "${input.right.label}"} — сначала разбор, в последнем поле winner укажи ровно одну цифру (label победителя), без слова «Драфт» и пояснений.`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return [
    { role: "system", content: input.basePrompt },
    { role: "user", content: user },
  ];
}

// Строгая сверка winner с одной из трёх меток тай-брейка (ровно одна цифра).
export function resolveWinner3(value: string, validLabels: readonly string[]): string | null {
  const v = value.trim();
  return validLabels.includes(v) ? v : null;
}

function shuffleArray<T>(arr: readonly T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildTiebreakerMessages(
  input: JudgeTiebreakerInput,
  shown: readonly [JudgeTiebreakerInput["drafts"][number], JudgeTiebreakerInput["drafts"][number], JudgeTiebreakerInput["drafts"][number]],
  error: string | null,
): ChatMessage[] {
  const labelsHint = shown.map((d) => `"${d.label}"`).join(", ");
  // Обоснования (justification) шагов 1–3 намеренно не передаются: шаг 4 оценивает тексты «на свежую голову».
  const user = [
    input.rules,
    ...shown.map((d) => draftBlock(d.label, d.text)),
    input.preferences ? `Предпочтения (самообучение):\n${input.preferences}` : "",
    error
      ? `Прошлая попытка невалидна: ${error}\nВерни строго JSON {"justification":"...","winner":${labelsHint}} — сначала разбор, в последнем поле winner укажи ровно одну цифру без слов и пояснений.`
      : `Верни строго JSON {"justification":"обоснование","winner":${labelsHint}} — сначала разбор всех трёх драфтов, в последнем поле winner укажи ровно одну цифру (label победителя), без слова «Драфт» и пояснений.`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return [
    { role: "system", content: input.tiebreakerPrompt },
    { role: "user", content: user },
  ];
}

// Шаг 4 (тай-брейк при цикле 1:1:1): перемешиваем 3 драфта и сохраняем порядок показа в left/right/thirdLabel.
export async function runJudgeTiebreakerStep(
  input: JudgeTiebreakerInput,
  chat: ChatFn,
): Promise<JudgeStepRecord> {
  const shown = shuffleArray(input.drafts) as [
    JudgeTiebreakerInput["drafts"][number],
    JudgeTiebreakerInput["drafts"][number],
    JudgeTiebreakerInput["drafts"][number],
  ];
  const validLabels = shown.map((d) => d.label);

  let lastError: string | null = null;
  let totalCost = 0;
  let usedFallback = false;
  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    const messages = buildTiebreakerMessages(input, shown, lastError);
    const llm = await chat(messages);
    totalCost += llm.cost ?? 0;
    if (llm.fallback) usedFallback = true;
    const verdict = parseVerdict(llm.text);
    const winner = verdict ? resolveWinner3(verdict.winner, validLabels) : null;
    if (verdict && winner) {
      return {
        step: 4,
        leftLabel: shown[0].label,
        rightLabel: shown[1].label,
        thirdLabel: shown[2].label,
        winnerLabel: winner,
        justification: verdict.justification,
        cost: totalCost,
        goodCost: llm.cost ?? 0,
        model: llm.model,
        fallback: usedFallback,
        attempts: attempt,
      };
    }
    lastError = `Ответ не содержит корректный JSON с justification и winner (строго одна цифра: ${validLabels.map((l) => `"${l}"`).join(", ")}).`;
    console.warn(
      `[judge] шаг 4 (тай-брейк), попытка ${attempt}: невалидный вердикт — ${llm.text.slice(0, 500)}`,
    );
  }
  throw new Error("judge: не удалось получить валидный вердикт тай-брейка");
}

// Один попарный шаг сравнения двух драфтов (шаги 1–3 Round-Robin).
export async function runJudgeStep(
  stepNumber: number,
  input: JudgeStepInput,
  chat: ChatFn,
): Promise<JudgeStepRecord> {
  const { left, right } = input;

  let lastError: string | null = null;
  let totalCost = 0;
  let usedFallback = false;
  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    const messages = buildMessages(input, lastError);
    const llm = await chat(messages);
    totalCost += llm.cost ?? 0;
    if (llm.fallback) usedFallback = true;
    const verdict = parseVerdict(llm.text);
    const winner = verdict ? resolveWinner(verdict.winner, left, right) : null;
    if (verdict && winner) {
      return {
        step: stepNumber,
        leftLabel: left.label,
        rightLabel: right.label,
        winnerLabel: winner,
        justification: verdict.justification,
        cost: totalCost,
        goodCost: llm.cost ?? 0,
        model: llm.model,
        fallback: usedFallback,
        attempts: attempt,
      };
    }
    lastError = `Ответ не содержит корректный JSON с justification и winner (строго одна цифра: "${left.label}" или "${right.label}").`;
    console.warn(
      `[judge] шаг ${stepNumber}, попытка ${attempt}: невалидный вердикт — ${llm.text.slice(0, 500)}`,
    );
  }
  throw new Error("judge: не удалось получить валидный вердикт");
}
