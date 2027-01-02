// Оркестратор этапа перегенерации (Regeneration): 1 проход после валидации.
// Сбой перегенерации (отсутствует промпт в БД, ошибка LLM или гвардов) фиксируется в RegenerationRun со status="failed".
// Стоимость этапа возвращается наружу в RunRegenerationOutput.cost для записи в PipelineRun.costs.
import { chatWithFallback } from "@/shared/lib/llm";
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import type { ChatFn, ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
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
  loadWinnerProblemsSummary,
} from "./lib/loaders";
import { saveRegenerationRun } from "./lib/persist-regeneration";
import { prepareRegenerationInput } from "./steps/input";
import { buildRegenerationMessages } from "./steps/prompt";
import { parseRegenerationOutput } from "./steps/parse";
import { checkRegenerationGuards } from "./steps/guard";
import { computeRegenerationDiff } from "./steps/diff";
import type {
  RegenerationDeps,
  RegenerationFixItem,
  RegenerationGuardWarning,
  RegenerationMode,
  RunRegenerationInput,
  RunRegenerationOutput,
  WinnerProblemsSummary,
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
      fixes: null,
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
      fixes: null,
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
  const getWinnerSummary = deps.loadWinnerProblemsSummary ?? loadWinnerProblemsSummary;
  const resolveWinnerSummary = async (): Promise<WinnerProblemsSummary | null> => {
    if (input.winnerProblemsSummary !== undefined) return input.winnerProblemsSummary;
    if (!input.generatedPostId) return null;
    return getWinnerSummary(input.generatedPostId).catch((err) => {
      console.warn(`[regeneration] не удалось загрузить WinnerProblemsSummury: ${(err as Error).message}`);
      return null;
    });
  };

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
    const [promptFile, guardrailsFile, bestExamples, markerRules, winnerProblemsSummary] =
      await Promise.all([
        getPrompt(),
        getGuardrails(),
        getBestExamples(REGENERATOR_BEST_EXAMPLE_IDS),
        getMarkerRules().catch(() => []),
        resolveWinnerSummary(),
      ]);

    promptVersion = promptFile.version;
    bestExampleIds = bestExamples.map((b) => b.id);

    const prepared = prepareRegenerationInput({
      pillar: input.pillar,
      topic: input.topic,
      oldText: input.oldText,
      verdict: input.verdict,
      issues,
      claims: input.claims,
      bundleContext: input.bundleContext,
      bestExamples,
      winnerProblemsSummary,
    });
    mode = prepared.mode;
    usedFullBundle = prepared.usedFullBundle;

    const temperature = REGENERATOR_TEMPERATURES[prepared.mode];
    const baseMessages = buildRegenerationMessages(
      prepared,
      promptFile.text,
      guardrailsFile.text,
    );

    const outcome = await withStepDeadline<{
      text: string;
      fixes: RegenerationFixItem[];
      parseWarnings: string[];
      guardWarnings: RegenerationGuardWarning[];
    } | null>(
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

        let lastAssistantText: string | null = null;

        for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
          attempts = attempt;
          if (sig.aborted) {
            throw new Error("regeneration: операция прервана по сигналу отмены");
          }

          // Диалоговый retry сохраняет прошлый ответ модели только после ошибок парсера/гварда;
          // при сетевом/транспортном throw lastAssistantText сбрасывается, чтобы не тащить мусорный контекст.
          const messages: ChatMessage[] =
            attempt === 1 || lastAssistantText === null
              ? baseMessages
              : [
                  ...baseMessages,
                  { role: "assistant", content: lastAssistantText },
                  {
                    role: "user",
                    content: `Прошлый ответ не прошёл проверку: ${lastError}. Исправь ошибку и верни строго два блока подряд: <fixes>...</fixes> и <regenerated_post>...</regenerated_post>.`,
                  },
                ];

          let llm;
          try {
            llm = await chat(messages);
          } catch (err) {
            lastAssistantText = null;
            lastError = (err as Error).message;
            console.warn(`[regeneration] попытка ${attempt}: ошибка вызова LLM — ${lastError}`);
            if (sig.aborted || attempt >= RETRY_DEFAULTS.validateAttempts) {
              throw err;
            }
            continue;
          }

          // Default chatWithFallback уже учёл стоимость через onCost — складываем r.cost только для DI-мока.
          if (deps.chat) addCost(llm.cost ?? 0);
          if (llm.model) model = llm.model;
          if (llm.fallback) usedFallback = true;
          lastAssistantText = llm.text;

          const parsed = parseRegenerationOutput(llm.text, prepared.issues);
          if (!parsed.ok) {
            lastError = parsed.error;
            console.warn(`[regeneration] попытка ${attempt}: ошибка XML/<fixes> — ${parsed.error}`);
            continue;
          }

          const guard = checkRegenerationGuards({
            oldText: input.oldText,
            regeneratedText: parsed.text,
            issues: prepared.issues,
            hasGroundednessIssues: prepared.hasGroundednessIssues,
            factContext: prepared.contextText,
            contextKind: prepared.contextKind,
          });
          if (!guard.ok) {
            lastError = guard.reason;
            console.warn(`[regeneration] попытка ${attempt}: отклонён гвардом — ${guard.reason}`);
            continue;
          }

          for (const w of parsed.warnings) {
            console.warn(`[regeneration] warning (<fixes>): ${w}`);
          }
          for (const w of guard.warnings) {
            console.warn(`[regeneration] warning (${w.kind}): ${w.message}`);
          }

          winningCallCost = llm.cost ?? 0;
          return {
            text: parsed.text,
            fixes: parsed.fixes,
            parseWarnings: parsed.warnings,
            guardWarnings: guard.warnings,
          };
        }

        return null;
      },
      deps.signal,
    );

    if (outcome) {
      const diff = computeRegenerationDiff({
        oldText: input.oldText,
        regeneratedText: outcome.text,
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
        regeneratedText: outcome.text,
        diff,
        inputIssues: prepared.issues,
        fixes: outcome.fixes,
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
        regeneratedText: outcome.text,
        diff,
        inputIssues: prepared.issues,
        fixes: outcome.fixes,
        parseWarnings: outcome.parseWarnings,
        guardWarnings: outcome.guardWarnings,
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
    fixes: null,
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
    fixes: null,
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
