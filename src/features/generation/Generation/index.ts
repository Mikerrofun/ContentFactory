// Оркестратор шага Generation: G1 assemble → create(post+draft) → G2 cleaner → G3 multi ×3 →
// G4/G5 judge → G6 title → G7 persist. После каждого шага обновляет GeneratedPost.status
// и (если задан onEvent) эмитит событие прогона для SSE-стрима.
// Все вызовы модели — через withRetry (внутри chatWithFallback/chatTemp).
import { chatWithFallback } from "../BodyGeneration/lib/llm";
import { createGeneratedPost, pillarToPostType, saveGenerationResult } from "../BodyGeneration/lib/persist-generation";
import { generateTitle, loadTitleFiles, loadTitleFileRefs } from "../title";
import { collectUsedPromptFiles } from "../lib/prompt-file-usage";
import { persistPrompts } from "../lib/persist-prompts";
import { assembleStep } from "./steps/assemble";
import { cleanPrompt } from "./steps/cleaner";
import { buildDraftLegend, generateDrafts } from "./steps/multi";
import { judgeDrafts } from "./steps/judge";
import {
  CLEANER_MAX_TOKENS,
  GEN_RUN_TIMEOUT_MS,
  JUDGE_MAX_TOKENS,
  JUDGE_RETRY_ATTEMPTS,
  STEP_TIMEOUTS,
} from "./config/generation.config";
import type { ChatFn } from "../BodyGeneration/lib/chat-types";
import type { GenerationInput, PromptFileRef } from "../BodyGeneration/types/generation.types";
import type { ChatTempFn } from "./steps/multi/types";
import type {
  FlowState,
  GenerationDeps,
  RunGenerationInput,
  RunGenerationOutput,
} from "./types/generation-flow.types";

// Дедлайн одного шага: дочерний AbortSignal к корневому. При срабатывании таймера шага
// бросаем понятную ошибку («cleaner: превышен дедлайн шага»), а не безликое «Aborted»;
// при отмене корня — пробрасываем как есть.
async function withStepDeadline<T>(
  name: string,
  ms: number,
  rootSignal: AbortSignal,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const ctrl = new AbortController();
  const onRootAbort = () => ctrl.abort();
  rootSignal.addEventListener("abort", onRootAbort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fn(ctrl.signal);
  } catch (e) {
    if (ctrl.signal.aborted && !rootSignal.aborted) {
      throw new Error(`${name}: превышен дедлайн шага (${Math.round(ms / 60000)} мин)`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
    rootSignal.removeEventListener("abort", onRootAbort);
  }
}

export async function runGeneration(input: RunGenerationInput, deps: GenerationDeps = {}): Promise<RunGenerationOutput> {
  // Корневой дедлайн прогона: общий AbortSignal для всех LLM-вызовов G1..G7 (страховка).
  // При зависании (судья/модель) прогон падает по AbortError, а не висит вечно.
  const runAbort = new AbortController();
  const timer = setTimeout(() => runAbort.abort(), GEN_RUN_TIMEOUT_MS);
  const signal = runAbort.signal;

  // Фабрики чат-функций: каждая берёт сигнал своего шага (per-step дедлайн).
  const makeChat = (sig: AbortSignal): ChatFn => deps.chat ?? ((m) => chatWithFallback(m, { signal: sig }));
  const makeChatTemp = (sig: AbortSignal): NonNullable<GenerationDeps["chatTemp"]> =>
    deps.chatTemp ?? ((m, t) => chatWithFallback(m, { temperature: t, signal: sig }));
  // Cleaner — свой кейс (Qwen4 Flex, кэш статик. промпта), увеличенный вывод под большие диффы.
  const makeChatCleaner = (sig: AbortSignal): ChatFn =>
    deps.chatCleaner ?? ((m) => chatWithFallback(m, { case: "cleaner", maxTokens: CLEANER_MAX_TOKENS, signal: sig }));
  // Судья — свой лимит ретраев: шаг тяжёлый (2 сравнения × 3 JSON-попытки), лишние
  // повторы не спасают от лимита провайдера, а дедлайн шага выедают.
  const makeChatJudge = (sig: AbortSignal): ChatFn =>
    deps.chat ??
    ((m) =>
      chatWithFallback(m, {
        signal: sig,
        retryAttempts: JUDGE_RETRY_ATTEMPTS,
        maxTokens: JUDGE_MAX_TOKENS,
        responseFormat: { type: "json_object" },
      }));

  const genInput: GenerationInput = {
    pillar: input.pillar,
    format: input.format,
    description: input.description,
    bundle: input.bundle,
    trace: input.trace,
  };

  const flow: FlowState = {
    pipelineRunId: input.pipelineRunId,
    generatedPostId: null,
    input: genInput,
    bundle: input.bundle,
  };

  // Эмит события прогона (только если задан runId + наблюдатель).
  const emit = deps.onEvent
    ? (evt: Parameters<NonNullable<GenerationDeps["onEvent"]>>[0]): void => {
        if (flow.pipelineRunId) deps.onEvent?.(evt);
      }
    : undefined;

  const createPost = deps.createGeneratedPost ?? createGeneratedPost;
  const writePrompts = deps.persistPrompts ?? persistPrompts;
  const doAssemble = deps.assemble ?? assembleStep;
  const doClean = deps.cleanPrompt ?? cleanPrompt;
  const doDrafts = deps.generateDrafts ?? generateDrafts;
  const doJudge = deps.judge ?? ((drafts, c) => judgeDrafts(flow.generatedPostId!, drafts, c));
  const makeTitle = deps.generateTitle ?? generateTitle;
  const loadTitle = deps.loadTitleFiles ?? loadTitleFiles;
  const loadTitleRefs = deps.loadTitleRefs ?? loadTitleFileRefs;
  const saveResult = deps.saveResult ?? saveGenerationResult;

  // G1. assemble (в памяти; БД не трогаем).
  flow.assembledPrompt = await doAssemble(genInput);

  // Создаём GeneratedPost сразу с promptDraft + status=assembled (FK для judge).
  flow.generatedPostId = await createPost({
    pipelineRunId: input.pipelineRunId,
    type: pillarToPostType(input.pillar),
    anchorId: input.anchorId,
    topic: input.topic,
    format: input.format,
    promptDraft: flow.assembledPrompt,
  });

  emit?.({ type: "assembled", runId: flow.pipelineRunId!, promptFiles: await collectUsedPromptFiles(), cost: 0 });

  // G2. cleaner (diff-агент) — читает promptDraft из БД, пишет prompt только при ok.
  // При ok=false (откат) prompt НЕ пишем; для G3 берём cleanPrompt из assembled (result.text).
  try {
    // Стоимость cleaner копим по всем попыткам (внутри cleanPrompt).
    let cleanerCost = 0;
    const cleaned = await withStepDeadline("cleaner", STEP_TIMEOUTS.cleaner, signal, async (sig) => {
      const chatCleaner = makeChatCleaner(sig);
      const tracked: ChatFn = async (m) => {
        const r = await chatCleaner(m);
        cleanerCost += r.cost ?? 0;
        return r;
      };
      return doClean(flow.generatedPostId!, tracked, { evalResult: input.evalResult ?? null });
    });
    flow.cleanPrompt = cleaned.text;
    if (cleaned.ok) {
      await writePrompts(flow.generatedPostId!, { prompt: cleaned.text, status: "cleaned" });
    } else {
      console.warn(`[generation] cleaner откатился на assembled (ok=false) для ${flow.generatedPostId}`);
      await writePrompts(flow.generatedPostId!, { status: "cleaned" });
    }

    emit?.({
      type: "cleaned",
      runId: flow.pipelineRunId!,
      ok: cleaned.ok,
      percent: cleaned.percent ?? null,
      version: cleaned.version ?? null,
      maxTokens: cleaned.maxTokens ?? CLEANER_MAX_TOKENS,
      blocks: cleaned.blocks ?? [],
      cost: cleanerCost,
    });

    // G3. multi ×3 → status=drafted. Углы — по пиллару (тип поста) + seed=generatedPostId (ротация).
    let draftsCost = 0;
    flow.drafts = await withStepDeadline("drafts", STEP_TIMEOUTS.drafts, signal, async (sig) => {
      const chatTemp = makeChatTemp(sig);
      const tracked: ChatTempFn = async (m, t) => {
        const r = await chatTemp(m, t);
        draftsCost += r.cost ?? 0;
        return r;
      };
      return doDrafts(flow.cleanPrompt!, tracked, input.pillar, flow.generatedPostId!);
    });
    await writePrompts(flow.generatedPostId!, { status: "drafted" });

    emit?.({
      type: "drafts",
      runId: flow.pipelineRunId!,
      legend: buildDraftLegend(),
      drafts: flow.drafts,
      cost: draftsCost,
    });

    // G4/G5. judge (свои колонки) → status=judged.
    const judged = await withStepDeadline("judge", STEP_TIMEOUTS.judge, signal, (sig) =>
      doJudge(flow.drafts!, makeChatJudge(sig)),
    );
    flow.winner = judged.winner;
    await writePrompts(flow.generatedPostId!, { status: "judged" });

    emit?.({
      type: "judge",
      runId: flow.pipelineRunId!,
      winnerLabel: judged.winner.label,
      promptFileVersion: judged.promptFileVersion,
      steps: judged.steps,
      cost: judged.cost,
    });

    // G6. title — по телу победителя → status=titled.
    const titleOut = await withStepDeadline("title", STEP_TIMEOUTS.title, signal, async (sig) =>
      makeTitle(
        {
          topic: input.topic,
          pillar: input.pillar,
          format: input.format,
          body: flow.winner!.text,
          files: await loadTitle(),
          fileRefs: await loadTitleRefs(),
        },
        makeChat(sig),
      ),
    );
    await writePrompts(flow.generatedPostId!, { status: "titled" });

    emit?.({
      type: "title",
      runId: flow.pipelineRunId!,
      title: titleOut.title,
      model: titleOut.model,
      files: titleOut.files,
      cost: titleOut.cost,
    });

    // G7. persist result (body/model/fallback победителя) + status=done.
    await saveResult(flow.generatedPostId!, {
      title: titleOut.title,
      body: flow.winner!.text,
      model: flow.winner!.model,
      fallback: flow.winner!.fallback,
      status: "done",
    });

    return {
      generatedPostId: flow.generatedPostId!,
      title: titleOut.title,
      body: flow.winner!.text,
      model: flow.winner!.model,
      fallback: flow.winner!.fallback,
    };
  } catch (e) {
    await writePrompts(flow.generatedPostId, { status: "failed" }).catch((we) => {
      console.error(`[generation] не удалось записать status=failed: ${(we as Error).message}`);
    });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export * from "./types/generation-flow.types";
export type { PromptFileRef };
