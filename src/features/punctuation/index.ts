// Оркестратор этапа Punctuation: бесплатный микро-проход пробелов + stateful-проход LLM (Span-Edit JSON).
// Паттерн ретраев аналогичен cleaner: валидные правки применяются сразу, а при доле отклонённых >= 30%
// на повтор отправляется обновлённый текст и только отклонённые правки с причинами.
// В финальный diff.edits попадает сумма ТОЛЬКО применённых правок по всем раундам.
// Этап подстраховочный — любой сбой LLM/JSON/гвардов никогда не роняет пайплайн:
// пишется PunctuationRun со status="failed", а пайплайн идёт дальше с входным текстом.
import { chatWithFallback } from "@/shared/lib/llm";
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import type { ChatFn } from "@/shared/lib/llm/types";
import {
  PUNCTUATION_MAX_REJECTED_RATIO,
  PUNCTUATION_MAX_TOKENS,
  PUNCTUATION_STEP_TIMEOUT_MS,
  PUNCTUATION_TEMPERATURE,
} from "./config/punctuation.config";
import { loadPunctuationPrompt } from "./config/punctuation.prompt";
import { savePunctuationRun } from "./lib/persist-punctuation";
import { applyTypographyRules } from "./steps/typography";
import { buildPunctuationMessages } from "./steps/prompt";
import { parsePunctuationResponse } from "./steps/parse";
import { applyAndGuardEdits } from "./steps/apply-and-guard";
import { scorePunctuationEdits } from "./steps/score";
import type {
  PunctuationDeps,
  PunctuationEdit,
  RunPunctuationInput,
  RunPunctuationOutput,
} from "./types/punctuation.types";

async function withStepDeadline<T>(
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>,
  parentSignal?: AbortSignal,
): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const signal = parentSignal ? AbortSignal.any([ctrl.signal, parentSignal]) : ctrl.signal;
  try {
    return await fn(signal);
  } catch (e) {
    if (ctrl.signal.aborted && !parentSignal?.aborted) {
      throw new Error(`punctuation: превышен дедлайн шага (${Math.round(ms / 60000)} мин)`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function runPunctuation(
  input: RunPunctuationInput,
  deps: PunctuationDeps = {},
): Promise<RunPunctuationOutput> {
  const startedAt = Date.now();
  const persist = deps.persist ?? ((record) => savePunctuationRun(record));
  const loadPrompt = deps.loadPrompt ?? loadPunctuationPrompt;
  let totalCost = 0;
  let goodCost = 0;
  let model: string | null = null;
  let usedFallback = false;
  let promptVersion: string | null = null;
  let attempts = 0;
  let lastError: string | null = null;
  const addCost = (c: number) => {
    if (Number.isFinite(c) && c >= 0) totalCost += c;
  };

  try {
    const prompt = await loadPrompt();
    const systemPrompt = prompt.text;
    promptVersion = prompt.version;

    const { textAfterRules, ruleEdits } = applyTypographyRules(input.text);

    let workingText = textAfterRules;
    let accumulatedApplied: PunctuationEdit[] = [];
    let pendingRejected: PunctuationEdit[] | undefined;
    let unresolvedRejected = 0;
    let completed = false;

    await withStepDeadline(
      PUNCTUATION_STEP_TIMEOUT_MS,
      async (sig) => {
        const chat: ChatFn =
          deps.chat ??
          ((m) =>
            chatWithFallback(m, {
              case: "punctuation",
              temperature: PUNCTUATION_TEMPERATURE,
              maxTokens: PUNCTUATION_MAX_TOKENS,
              responseFormat: { type: "json_object" },
              signal: sig,
              onCost: addCost,
            }));

        for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
          attempts = attempt;
          const messages = buildPunctuationMessages(workingText, systemPrompt, {
            error: lastError,
            rejectedEdits: pendingRejected,
          });

          let llm;
          try {
            llm = await chat(messages);
          } catch (err) {
            if (sig.aborted) throw err;
            lastError = (err as Error).message;
            console.warn(`[punctuation] попытка ${attempt}: ошибка LLM — ${lastError}`);
            continue;
          }

          if (deps.chat) addCost(llm.cost ?? 0);
          if (llm.model) model = llm.model;
          if (llm.fallback) usedFallback = true;

        const parsed = parsePunctuationResponse(llm.text);
        if (!parsed.ok) {
          lastError = parsed.error;
          console.warn(`[punctuation] попытка ${attempt}: ошибка JSON — ${parsed.error}`);
          continue;
        }

        const guarded = applyAndGuardEdits(workingText, parsed.edits, attempt);
        if (guarded.appliedEdits.length > 0) {
          workingText = guarded.correctedText;
          accumulatedApplied = [...accumulatedApplied, ...guarded.appliedEdits];
        }

        // Stateful-раунды пунктуации: если раунд применил >= 1 валидную правку ИЛИ закрыл шаг чисто,
        // стоимость его принятого LLM-вызова относится к goodCost; пустые/отклонённые целиком — к wastedCost.
        const isCleanRound = guarded.rejectedRatio < PUNCTUATION_MAX_REJECTED_RATIO;
        if (guarded.appliedEdits.length > 0 || isCleanRound) {
          goodCost += llm.cost ?? 0;
        }

        unresolvedRejected = guarded.rejectedEdits.length;

        // Если доля отклонённых < 30% (включая edits: []), принимаем результат без доп. ретрая.
        if (isCleanRound) {
          completed = true;
          break;
        }

        // Stateful-ретрай (>= 30% отклонено): валидные правки уже зафиксированы в workingText,
        // в следующую попытку отдаём обновлённый текст и только отклонённые правки с причинами.
        pendingRejected = guarded.rejectedEdits;
        lastError = `отклонено ${guarded.rejectedEdits.length} из ${parsed.edits.length} правок (${Math.round(guarded.rejectedRatio * 100)}%)`;
        console.warn(
          `[punctuation] попытка ${attempt}: ${lastError} — ${guarded.rejectionSummary ?? "причина не указана"}`,
        );
      }
      },
      deps.signal,
    );

    // Если хотя бы один раунд завершился чисто ИЛИ были валидно применены LLM-правки —
    // фиксируем суммарный diff только из применённых правок, не теряя уже исправленный текст.
    if (completed || accumulatedApplied.length > 0) {
      const allApplied: PunctuationEdit[] = [...ruleEdits, ...accumulatedApplied];
      const scored = scorePunctuationEdits(allApplied, unresolvedRejected);
      const durationMs = Date.now() - startedAt;

      const punctuationRunId = await persist({
        pipelineRunId: input.pipelineRunId,
        pillar: input.pillar,
        status: scored.status,
        diff: scored.diff,
        errorCount: scored.errorCount,
        score: scored.score,
        durationMs,
        model,
        promptVersion,
      });

      const clampedGood = Math.min(totalCost, Math.max(0, goodCost));
      const wastedCost = Math.max(0, totalCost - clampedGood);

      return {
        punctuationRunId,
        status: scored.status,
        correctedText: scored.status === "done" ? workingText : null,
        diff: scored.diff,
        errorCount: scored.errorCount,
        score: scored.score,
        durationMs,
        model,
        fallback: usedFallback,
        promptVersion,
        cost: totalCost,
        goodCost: clampedGood,
        wastedCost,
        attempts,
        error: null,
      };
    }

    lastError =
      lastError ??
      `не удалось получить валидный JSON правок после ${RETRY_DEFAULTS.validateAttempts} попыток`;
  } catch (e) {
    lastError = (e as Error).message;
    console.warn(`[punctuation] ошибка выполнения: ${lastError}`);
  }

  const durationMs = Date.now() - startedAt;
  const punctuationRunId = await persist({
    pipelineRunId: input.pipelineRunId,
    pillar: input.pillar,
    status: "failed",
    diff: null,
    errorCount: 0,
    score: null,
    durationMs,
    model,
    promptVersion,
  });

  return {
    punctuationRunId,
    status: "failed",
    correctedText: null,
    diff: null,
    errorCount: 0,
    score: null,
    durationMs,
    model,
    fallback: usedFallback,
    promptVersion,
    cost: totalCost,
    goodCost: 0,
    wastedCost: totalCost,
    attempts,
    error: lastError,
  };
}

export * from "./types/punctuation.types";
export * from "./config/punctuation.config";
export * from "./config/punctuation.prompt";
export * from "./steps/typography";
export * from "./steps/prompt";
export * from "./steps/parse";
export * from "./steps/apply-and-guard";
export * from "./steps/score";
