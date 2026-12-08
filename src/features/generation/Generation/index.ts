// Оркестратор Generation (G1..G7): статусы по шагам, события SSE, цена — в PipelineRun.costs.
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
import type { CostStep } from "@/features/pipeline/events";
import type {
  FlowState,
  GenerationDeps,
  RunGenerationInput,
  RunGenerationOutput,
} from "./types/generation-flow.types";

// Дедлайн шага: понятная ошибка вместо безликого Abort.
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
  // Корневой дедлайн всех LLM-вызовов прогона.
  const runAbort = new AbortController();
  const timer = setTimeout(() => runAbort.abort(), GEN_RUN_TIMEOUT_MS);
  const signal = runAbort.signal;

  const makeChat = (sig: AbortSignal): ChatFn => deps.chat ?? ((m) => chatWithFallback(m, { signal: sig }));
  const makeChatTemp = (sig: AbortSignal): NonNullable<GenerationDeps["chatTemp"]> =>
    deps.chatTemp ?? ((m, t) => chatWithFallback(m, { temperature: t, signal: sig }));
  // Cleaner: свой кейс и увеличенный вывод под большие диффы.
  const makeChatCleaner = (sig: AbortSignal): ChatFn =>
    deps.chatCleaner ?? ((m) => chatWithFallback(m, { case: "cleaner", maxTokens: CLEANER_MAX_TOKENS, signal: sig }));
  // Judge: меньше ретраев — не выедают дедлайн шага.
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

  const emit = deps.onEvent
    ? (evt: Parameters<NonNullable<GenerationDeps["onEvent"]>>[0]): void => {
        if (flow.pipelineRunId) deps.onEvent?.(evt);
      }
    : undefined;

  // Учёт цены: tracked-обёртки копят фактический usage.cost всех попыток; запись в PipelineRun.costs — после шага.
  let activeCostStep: CostStep | null = null;
  const partialCosts: Partial<Record<CostStep, number>> = {};
  const recordedCostSteps = new Set<CostStep>();
  const recordCostOnce = async (step: CostStep, cost: number): Promise<void> => {
    if (recordedCostSteps.has(step)) return;
    recordedCostSteps.add(step);
    await deps.recordCost?.(step, cost);
  };
  const trackCost =
    (step: CostStep) =>
    (cost: number): void => {
      partialCosts[step] = (partialCosts[step] ?? 0) + cost;
    };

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

  flow.assembledPrompt = await doAssemble(genInput);
  flow.generatedPostId = await createPost({
    pipelineRunId: input.pipelineRunId,
    type: pillarToPostType(input.pillar),
    anchorId: input.anchorId,
    topic: input.topic,
    format: input.format,
    promptDraft: flow.assembledPrompt,
  });

  emit?.({ type: "assembled", runId: flow.pipelineRunId!, promptFiles: await collectUsedPromptFiles() });

  // ok=false у cleaner → prompt не пишем, G3 берёт assembled.
  try {
    activeCostStep = "cleaned";
    const cleaned = await withStepDeadline("cleaner", STEP_TIMEOUTS.cleaner, signal, async (sig) => {
      const chatCleaner = makeChatCleaner(sig);
      const tracked: ChatFn = async (m) => {
        const r = await chatCleaner(m);
        trackCost("cleaned")(r.cost ?? 0);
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

    await recordCostOnce("cleaned", partialCosts.cleaned ?? 0);
    emit?.({
      type: "cleaned",
      runId: flow.pipelineRunId!,
      ok: cleaned.ok,
      percent: cleaned.percent ?? null,
      version: cleaned.version ?? null,
      maxTokens: cleaned.maxTokens ?? CLEANER_MAX_TOKENS,
      blocks: cleaned.blocks ?? [],
    });

    // G3: multi ×3, углы по пиллару, seed=generatedPostId.
    activeCostStep = "drafts";
    flow.drafts = await withStepDeadline("drafts", STEP_TIMEOUTS.drafts, signal, async (sig) => {
      const chatTemp = makeChatTemp(sig);
      const tracked: ChatTempFn = async (m, t) => {
        const r = await chatTemp(m, t);
        trackCost("drafts")(r.cost ?? 0);
        return r;
      };
      return doDrafts(flow.cleanPrompt!, tracked, input.pillar, flow.generatedPostId!);
    });
    await writePrompts(flow.generatedPostId!, { status: "drafted" });

    await recordCostOnce("drafts", partialCosts.drafts ?? 0);
    emit?.({
      type: "drafts",
      runId: flow.pipelineRunId!,
      legend: buildDraftLegend(),
      drafts: flow.drafts,
    });

    // G4/G5. judge (свои колонки) → status=judged.
    activeCostStep = "judge";
    const judged = await withStepDeadline("judge", STEP_TIMEOUTS.judge, signal, async (sig) => {
      const chatJudge = makeChatJudge(sig);
      const trackedJudge: ChatFn = async (m) => {
        const r = await chatJudge(m);
        trackCost("judge")(r.cost ?? 0);
        return r;
      };
      return doJudge(flow.drafts!, trackedJudge);
    });
    flow.winner = judged.winner;
    await writePrompts(flow.generatedPostId!, { status: "judged" });

    // max: tracked видит невалидные попытки, judged.cost страхует DI-judge без chat-вызовов.
    await recordCostOnce("judge", Math.max(partialCosts.judge ?? 0, judged.cost));
    emit?.({
      type: "judge",
      runId: flow.pipelineRunId!,
      winnerLabel: judged.winner.label,
      promptFileVersion: judged.promptFileVersion,
      steps: judged.steps,
    });

    // G6: title по телу победителя.
    activeCostStep = "title";
    const titleOut = await withStepDeadline("title", STEP_TIMEOUTS.title, signal, async (sig) => {
      const chatTitle = makeChat(sig);
      const trackedTitle: ChatFn = async (m) => {
        const r = await chatTitle(m);
        trackCost("title")(r.cost ?? 0);
        return r;
      };
      return makeTitle(
        {
          topic: input.topic,
          pillar: input.pillar,
          format: input.format,
          body: flow.winner!.text,
          files: await loadTitle(),
          fileRefs: await loadTitleRefs(),
        },
        trackedTitle,
      );
    });
    await writePrompts(flow.generatedPostId!, { status: "titled" });

    await recordCostOnce("title", Math.max(partialCosts.title ?? 0, titleOut.cost));
    emit?.({
      type: "title",
      runId: flow.pipelineRunId!,
      title: titleOut.title,
      model: titleOut.model,
      files: titleOut.files,
    });

    // G7: persist результата победителя.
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
    // Частичная цена: пишутся уже потраченные попытки до rethrow.
    if (activeCostStep) {
      await recordCostOnce(activeCostStep, partialCosts[activeCostStep] ?? 0).catch((ce) => {
        console.error(
          `[generation] не удалось записать частичную цену шага ${activeCostStep}: ${(ce as Error).message}`,
        );
      });
    }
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
