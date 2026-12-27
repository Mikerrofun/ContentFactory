// Оркестратор этапа перегенерации (Regeneration): 1 проход после валидации.
// Сбой перегенерации (отсутствует промпт в БД, ошибка LLM или гвардов) никогда не роняет пайплайн:
// пишется RegenerationRun со status="failed", а исходный текст G7 сохраняется.
// Стоимость этапа возвращается наружу в RunRegenerationOutput.cost для записи в PipelineRun.costs.
import { chatWithFallback } from "@/shared/lib/llm";
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import {
  GUARDRAILS_FILE,
  REGENERATION_PROMPT_FILE,
  REGENERATOR_BEST_EXAMPLE_IDS,
  REGENERATOR_MAX_TOKENS,
  REGENERATOR_STEP_TIMEOUT_MS,
  REGENERATOR_TEMPERATURES,
} from "./config/regeneration.config";
import {
  loadBestExamples,
  loadGuardrails,
  loadRegenerationMarkerRules,
  loadRegenerationPrompt,
} from "./lib/loaders";
import { saveRegenerationRun } from "./lib/persist-regeneration";
import { prepareRegenerationInput } from "./steps/input";
import { buildRegenerationMessages } from "./steps/prompt";
import { parseRegeneratedPost } from "./steps/parse";
import { checkRegenerationGuards } from "./steps/guard";
import { computeRegenerationDiff } from "./steps/diff";
import type {
  RegenerationDeps,
  RegenerationMode,
  RunRegenerationInput,
  RunRegenerationOutput,
} from "./types/regeneration.types";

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
      throw new Error(`regeneration: превышен дедлайн шага (${Math.round(ms / 60000)} мин)`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function runRegeneration(
  input: RunRegenerationInput,
  deps: RegenerationDeps = {},
): Promise<RunRegenerationOutput> {
  const startedAt = Date.now();
  const persist = deps.persistRegenerationRun ?? ((record) => saveRegenerationRun(record));
  const issues = input.summary?.issues ?? [];

  // Нет замечаний (или нет summary): LLM не вызываем, фиксируем status="skipped".
  if (!input.summary || issues.length === 0) {
    const regenerationRunId = await persist({
      pipelineRunId: input.pipelineRunId,
      pillar: input.pillar,
      status: "skipped",
      mode: null,
      usedFullBundle: false,
      oldText: input.oldText,
      regeneratedText: null,
      diff: null,
      inputIssues: [],
      bestExampleIds: [],
      model: null,
      promptVersion: null,
    });
    return {
      regenerationRunId,
      status: "skipped",
      mode: null,
      usedFullBundle: false,
      oldText: input.oldText,
      regeneratedText: null,
      diff: null,
      inputIssues: [],
      bestExampleIds: [],
      model: null,
      promptVersion: null,
      cost: 0,
      goodCost: 0,
      wastedCost: 0,
      attempts: 0,
      error: null,
    };
  }

  const getPrompt = deps.loadRegenerationPrompt ?? loadRegenerationPrompt;
  const getGuardrails = deps.loadGuardrails ?? loadGuardrails;
  const getBestExamples = deps.loadBestExamples ?? loadBestExamples;
  const getMarkerRules =
    deps.loadMarkerRules ??
    (input.markerRules ? async () => input.markerRules! : loadRegenerationMarkerRules);

  let mode: RegenerationMode | null = null;
  let usedFullBundle = false;
  let bestExampleIds: string[] = [];
  let promptVersion: string | null = null;
  let model: string | null = null;
  let usedFallback = false;
  let totalCost = 0;
  let winningCallCost = 0;
  let attempts = 0;
  let lastError: string | null = null;
  const addCost = (c: number) => {
    if (Number.isFinite(c) && c >= 0) totalCost += c;
  };

  try {
    const [promptFile, guardrailsFile, bestExamples, markerRules] = await Promise.all([
      getPrompt(),
      getGuardrails(),
      getBestExamples(REGENERATOR_BEST_EXAMPLE_IDS),
      getMarkerRules().catch(() => []),
    ]);

    promptVersion = promptFile.version;
    bestExampleIds = bestExamples.map((b) => b.id);

    const prepared = prepareRegenerationInput({
      pillar: input.pillar,
      topic: input.topic,
      oldText: input.oldText,
      verdict: input.verdict,
      issues,
      bundleContext: input.bundleContext,
      bestExamples,
    });
    mode = prepared.mode;
    usedFullBundle = prepared.usedFullBundle;

    const temperature = REGENERATOR_TEMPERATURES[prepared.mode];

    const regeneratedText = await withStepDeadline(
      REGENERATOR_STEP_TIMEOUT_MS,
      async (sig) => {
        const chat: ChatFn =
          deps.chat ??
          ((m) =>
            chatWithFallback(m, {
              case: "regenerator",
              temperature,
              maxTokens: REGENERATOR_MAX_TOKENS,
              signal: sig,
              onCost: addCost,
            }));

        for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
          attempts = attempt;
          const messages = buildRegenerationMessages(
            prepared,
            promptFile.text,
            guardrailsFile.text,
            lastError,
          );
          const llm = await chat(messages);
          // Default chatWithFallback уже учёл стоимость через onCost — складываем r.cost только для DI-мока.
          if (deps.chat) addCost(llm.cost ?? 0);
          if (llm.model) model = llm.model;
          if (llm.fallback) usedFallback = true;

          const parsed = parseRegeneratedPost(llm.text);
          if (!parsed.ok) {
            lastError = parsed.error;
            console.warn(`[regeneration] попытка ${attempt}: ошибка XML — ${parsed.error}`);
            continue;
          }

          const guard = checkRegenerationGuards({
            oldText: input.oldText,
            regeneratedText: parsed.text,
            issues: prepared.issues,
            hasGroundednessIssues: prepared.hasGroundednessIssues,
            factContext: prepared.contextText,
          });
          if (!guard.ok) {
            lastError = guard.reason;
            console.warn(`[regeneration] попытка ${attempt}: отклонён гвардом — ${guard.reason}`);
            continue;
          }

          winningCallCost = llm.cost ?? 0;
          return parsed.text;
        }

        return null;
      },
      deps.signal,
    );

    if (regeneratedText) {
      const diff = computeRegenerationDiff({
        oldText: input.oldText,
        regeneratedText,
        markerRules,
        usedFiles: [
          { name: REGENERATION_PROMPT_FILE, version: promptFile.version },
          { name: GUARDRAILS_FILE, version: guardrailsFile.version },
        ],
      });

      const regenerationRunId = await persist({
        pipelineRunId: input.pipelineRunId,
        pillar: input.pillar,
        status: "done",
        mode,
        usedFullBundle,
        oldText: input.oldText,
        regeneratedText,
        diff,
        inputIssues: prepared.issues,
        bestExampleIds,
        model,
        promptVersion,
      });

      const goodCost = Math.min(totalCost, Math.max(0, winningCallCost));
      const wastedCost = Math.max(0, totalCost - goodCost);

      return {
        regenerationRunId,
        status: "done",
        mode,
        usedFullBundle,
        oldText: input.oldText,
        regeneratedText,
        diff,
        inputIssues: prepared.issues,
        bestExampleIds,
        model,
        fallback: usedFallback,
        promptVersion,
        cost: totalCost,
        goodCost,
        wastedCost,
        attempts,
        durationMs: Date.now() - startedAt,
        error: null,
      };
    }

    lastError =
      lastError ??
      `не удалось получить валидный перегенерированный текст после ${RETRY_DEFAULTS.validateAttempts} попыток`;
  } catch (e) {
    lastError = (e as Error).message;
    console.warn(`[regeneration] ошибка выполнения: ${lastError}`);
  }

  const regenerationRunId = await persist({
    pipelineRunId: input.pipelineRunId,
    pillar: input.pillar,
    status: "failed",
    mode,
    usedFullBundle,
    oldText: input.oldText,
    regeneratedText: null,
    diff: null,
    inputIssues: issues,
    bestExampleIds,
    model,
    promptVersion,
  });

  return {
    regenerationRunId,
    status: "failed",
    mode,
    usedFullBundle,
    oldText: input.oldText,
    regeneratedText: null,
    diff: null,
    inputIssues: issues,
    bestExampleIds,
    model,
    fallback: usedFallback,
    promptVersion,
    cost: totalCost,
    goodCost: 0,
    wastedCost: totalCost,
    attempts,
    durationMs: Date.now() - startedAt,
    error: lastError,
  };
}

export * from "./types/regeneration.types";
export * from "./config/regeneration.config";
export * from "./steps/input";
export * from "./steps/prompt";
export * from "./steps/parse";
export * from "./steps/guard";
export * from "./steps/diff";
