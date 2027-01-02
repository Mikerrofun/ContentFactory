// Суммаризация обоснований победившего драфта (DraftJudge.WinnerProblemsSummury).
// В LLM уходят только выигранные шаги и без текста самого драфта: задача шага —
// убрать упоминания соперников и склеить замечания/общие напутствия, ничего не выдумывая.
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import { extractJsonObject } from "@/shared/lib/extract-json";
import type { ChatFn, ChatMessage } from "../../../BodyGeneration/lib/chat-types";
import {
  WINNER_PROBLEM_CATEGORIES,
  type JudgeStepRecord,
  type WinnerProblemCategory,
  type WinnerProblemsSummary,
  type WinnerSpecificProblem,
  type WinnerSummaryResult,
} from "./types";

const VALID_CATEGORIES = new Set<string>(WINNER_PROBLEM_CATEGORIES);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function selectWinnerSteps(
  steps: readonly JudgeStepRecord[],
  winnerLabel: string,
): JudgeStepRecord[] {
  return steps
    .filter((s) => s.winnerLabel === winnerLabel && s.justification.trim().length > 0)
    .sort((a, b) => a.step - b.step);
}

export function normalizeWinnerProblemsSummary(raw: unknown): WinnerProblemsSummary | null {
  if (!isRecord(raw)) return null;
  if (!Array.isArray(raw.specific) || !Array.isArray(raw.general_notes)) return null;

  const specific: WinnerSpecificProblem[] = [];
  for (const item of raw.specific) {
    if (!isRecord(item)) continue;
    const issue = typeof item.issue === "string" ? item.issue.trim() : "";
    if (!issue) continue;
    const where = typeof item.where === "string" ? item.where.trim() : "";
    const quote = typeof item.quote === "string" ? item.quote.trim() : "";
    const rawCategory = typeof item.category === "string" ? item.category.trim() : "";
    const category: WinnerProblemCategory = VALID_CATEGORIES.has(rawCategory)
      ? (rawCategory as WinnerProblemCategory)
      : "other";
    specific.push({ where, quote, category, issue });
  }

  const general_notes: string[] = [];
  const seenNotes = new Set<string>();
  for (const item of raw.general_notes) {
    if (typeof item !== "string") continue;
    const note = item.trim();
    if (!note) continue;
    const key = note.toLowerCase();
    if (seenNotes.has(key)) continue;
    seenNotes.add(key);
    general_notes.push(note);
  }

  return { specific, general_notes };
}

function parseWinnerProblemsSummary(rawText: string): WinnerProblemsSummary | null {
  const jsonText = extractJsonObject(rawText);
  if (!jsonText) return null;
  try {
    return normalizeWinnerProblemsSummary(JSON.parse(jsonText));
  } catch {
    return null;
  }
}

function buildSummaryMessages(
  winnerLabel: string,
  winnerSteps: readonly JudgeStepRecord[],
  summaryPrompt: string,
  error: string | null,
): ChatMessage[] {
  const blocks = winnerSteps.map(
    (s, idx) => `Обоснование ${idx + 1} (шаг ${s.step}):\n${s.justification.trim()}`,
  );
  const user = [
    `Победивший драфт: "${winnerLabel}"`,
    ...blocks,
    error
      ? `Прошлая попытка невалидна: ${error}\nВерни строго JSON {"specific":[{"where":"...","quote":"...","category":"liveliness|ai_pattern|phrasing|structure|overload|ending|tone|other","issue":"..."}],"general_notes":["..."]} без markdown-фенсов.`
      : `Верни строго JSON {"specific":[{"where":"...","quote":"...","category":"liveliness|ai_pattern|phrasing|structure|overload|ending|tone|other","issue":"..."}],"general_notes":["..."]} без markdown-фенсов.`,
  ].join("\n\n");

  return [
    { role: "system", content: summaryPrompt },
    { role: "user", content: user },
  ];
}

// Non-fatal: при ошибке LLM или невалидном JSON на всех попытках возвращает summary: null и error,
// не бросая исключение наружу, чтобы сбой суммаризатора не ронял шаг judge.
export async function summarizeWinnerProblems(params: {
  winnerLabel: string;
  steps: readonly JudgeStepRecord[];
  summaryPrompt: string;
  chat: ChatFn;
}): Promise<WinnerSummaryResult> {
  const winnerSteps = selectWinnerSteps(params.steps, params.winnerLabel);
  if (winnerSteps.length === 0) {
    return {
      summary: null,
      cost: 0,
      goodCost: 0,
      model: null,
      fallback: false,
      attempts: 0,
      error: null,
    };
  }

  let totalCost = 0;
  let usedFallback = false;
  let lastModel: string | null = null;
  let lastError: string | null = null;
  let attempts = 0;

  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    attempts = attempt;
    const messages = buildSummaryMessages(
      params.winnerLabel,
      winnerSteps,
      params.summaryPrompt,
      lastError,
    );
    let llm;
    try {
      llm = await params.chat(messages);
    } catch (err) {
      lastError = (err as Error).message;
      console.warn(`[judge-summary] попытка ${attempt}: ошибка LLM — ${lastError}`);
      continue;
    }

    totalCost += llm.cost ?? 0;
    if (llm.fallback) usedFallback = true;
    if (llm.model) lastModel = llm.model;

    const summary = parseWinnerProblemsSummary(llm.text);
    if (summary) {
      return {
        summary,
        cost: totalCost,
        goodCost: llm.cost ?? 0,
        model: llm.model,
        fallback: usedFallback,
        attempts: attempt,
        error: null,
      };
    }

    lastError = "Ответ не содержит валидный JSON с массивами specific и general_notes.";
    console.warn(
      `[judge-summary] попытка ${attempt}: невалидный JSON — ${llm.text.slice(0, 500)}`,
    );
  }

  return {
    summary: null,
    cost: totalCost,
    goodCost: 0,
    model: lastModel,
    fallback: usedFallback,
    attempts,
    error: lastError ?? "не удалось получить валидную суммаризацию обоснований победителя",
  };
}
