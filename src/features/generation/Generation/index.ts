// Оркестратор Generation (G1..G7): статусы по шагам, события SSE, честная цена (StepCostEntry) — в PipelineRun.costs.
import { chatWithFallback } from "../BodyGeneration/lib/llm";
import { createGeneratedPost, pillarToPostType, saveGenerationResult } from "../BodyGeneration/lib/persist-generation";
import { collectUsedPromptFiles } from "../lib/prompt-file-usage";
import { persistPrompts } from "../lib/persist-prompts";
import { assembleStep } from "./steps/assemble";
import { cleanPrompt } from "./steps/cleaner";
import { assertEvalContext } from "./steps/cleaner/types";
import { buildDraftLegend, generateDrafts, loadDraftAngles } from "./steps/multi";
import { judgeDrafts } from "./steps/judge";
import {
  CLEANER_MAX_TOKENS,
  DRAFTS_MAX_TOKENS,
  GEN_RUN_TIMEOUT_MS,
  JUDGE_MAX_TOKENS,
  JUDGE_SUMMARY_MAX_TOKENS,
  STEP_TIMEOUTS,
} from "./config/generation.config";
import type { ChatFn } from "../BodyGeneration/lib/chat-types";
import type { GenerationInput, PromptFileRef } from "../BodyGeneration/types/generation.types";
import type { ChatTempFn } from "./steps/multi/types";
import type { CostStep } from "@/features/pipeline/events";
import { buildStepCostEntry, type StepCostEntry } from "@/shared/lib/costs";
import { classifyStepError } from "@/shared/lib/error-codes";
import { createStepError } from "@/shared/lib/step-errors";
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
  if (rootSignal.aborted) {
    ctrl.abort();
  } else {
    rootSignal.addEventListener("abort", onRootAbort, { once: true });
  }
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
  // Страховка без EvalKit: падаем до G1/G2, а не чистим бандл «вслепую» (первичная проверка — в pipeline).
  assertEvalContext(input.evalContext);

  // Корневой дедлайн всех LLM-вызовов прогона, сцеплённый с внешним AbortSignal пайплайна.
  const runAbort = new AbortController();
  const timer = setTimeout(() => runAbort.abort(), GEN_RUN_TIMEOUT_MS);
  const onExternalAbort = () => runAbort.abort();
  if (deps.signal?.aborted) {
    runAbort.abort();
  } else {
    deps.signal?.addEventListener("abort", onExternalAbort, { once: true });
  }
  const signal = runAbort.signal;

  const genInput: GenerationInput = {
    pillar: input.pillar,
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

  // Учёт честных цен (StepCostEntry) без двойного сложения:
  // default chatWithFallback отдаёт цену через onCost; DI-моки учитываем по возвращённому r.cost.
  const partialCosts: Partial<Record<CostStep, number>> = {};
  const recordedCostSteps = new Set<CostStep>();
  let draftsSlotStatsRef: Record<string, StepCostEntry> = {};
  let draftsStartedAtRef = 0;
  const recordCostOnce = async (step: CostStep, entry: StepCostEntry): Promise<void> => {
    if (recordedCostSteps.has(step)) return;
    recordedCostSteps.add(step);
    await deps.recordCost?.(step, entry);
  };
  const trackCost =
    (step: CostStep) =>
    (cost: number): void => {
      if (Number.isFinite(cost) && cost >= 0) {
        partialCosts[step] = (partialCosts[step] ?? 0) + cost;
      }
    };

  const createPost = deps.createGeneratedPost ?? createGeneratedPost;
  const writePrompts = deps.persistPrompts ?? persistPrompts;
  const doAssemble = deps.assemble ?? assembleStep;
  const doClean =
    deps.cleanPrompt ??
    ((id, c, ctx, anchor, assembledPrompt) =>
      cleanPrompt(id, c, ctx, assembledPrompt !== undefined ? { assembledPrompt } : {}, anchor));
  const doDrafts = deps.generateDrafts ?? generateDrafts;
  const saveResult = deps.saveResult ?? saveGenerationResult;

  flow.assembledPrompt = await doAssemble(genInput);
  flow.generatedPostId = await createPost({
    pipelineRunId: input.pipelineRunId,
    type: pillarToPostType(input.pillar),
    anchorId: input.anchorId,
    topic: input.topic,
    promptDraft: flow.assembledPrompt,
  });

  emit?.({ type: "assembled", runId: flow.pipelineRunId!, promptFiles: await collectUsedPromptFiles() });

  try {
    // ── G2: Cleaner ──
    const cleanerStartedAt = Date.now();
    let cleanerModel: string | null = null;
    let cleanerFallback = false;
    let cleanerAttempts = 0;

    const cleaned = await withStepDeadline("cleaner", STEP_TIMEOUTS.cleaner, signal, async (sig) => {
      const baseCleaner: ChatFn =
        deps.chatCleaner ??
        ((m) =>
          chatWithFallback(m, {
            case: "cleaner",
            temperature: 0,
            maxTokens: CLEANER_MAX_TOKENS,
            signal: sig,
            onCost: trackCost("cleaned"),
          }));
      const tracked: ChatFn = async (m) => {
        cleanerAttempts += 1;
        const r = await baseCleaner(m);
        if (deps.chatCleaner) trackCost("cleaned")(r.cost ?? 0);
        if (r.model) cleanerModel = r.model;
        if (r.fallback) cleanerFallback = true;
        return r;
      };
      const anchorProfile = input.bundle.anchor.profile;
      const anchorContext = [anchorProfile.topic ? `Тема: ${anchorProfile.topic}` : "", anchorProfile.text]
        .filter(Boolean)
        .join("\n");
      return doClean(flow.generatedPostId!, tracked, input.evalContext, anchorContext, flow.assembledPrompt);
    });

    flow.cleanPrompt = cleaned.text;
    if (cleaned.ok) {
      await writePrompts(flow.generatedPostId!, { prompt: cleaned.text, status: "cleaned" });
    } else {
      console.warn(`[generation] cleaner откатился на assembled (ok=false) для ${flow.generatedPostId}`);
      await writePrompts(flow.generatedPostId!, { status: "cleaned" });
      deps.onStepError?.(
        createStepError({
          step: "cleaned",
          message: cleaned.error
            ? `cleaner откатился на assembled (ok=false): ${cleaned.error}`
            : "cleaner откатился на assembled (ok=false)",
          code: cleaned.error ? classifyStepError(cleaned.error) : "guard_rejected",
          fatal: false,
          attempts: cleaned.attempts ?? cleanerAttempts,
          model: cleaned.model ?? cleanerModel,
        }),
      );
    }

    const cleanerTotalCost = Math.max(partialCosts.cleaned ?? 0, cleaned.goodCost ?? 0);
    const cleanerGoodCost = cleaned.ok ? (cleaned.goodCost ?? cleanerTotalCost) : 0;
    await recordCostOnce(
      "cleaned",
      buildStepCostEntry({
        totalCost: cleanerTotalCost,
        goodCost: cleanerGoodCost,
        model: cleaned.model ?? cleanerModel,
        fallback: cleaned.fallback ?? cleanerFallback,
        attempts: cleaned.attempts ?? cleanerAttempts,
        durationMs: Date.now() - cleanerStartedAt,
      }),
    );
    emit?.({
      type: "cleaned",
      runId: flow.pipelineRunId!,
      ok: cleaned.ok,
      percent: cleaned.percent ?? null,
      version: cleaned.version ?? null,
      maxTokens: cleaned.maxTokens ?? CLEANER_MAX_TOKENS,
      blocks: cleaned.blocks ?? [],
    });

    // ── G3: Drafts ×3 ──
    const draftsStartedAt = Date.now();
    draftsStartedAtRef = draftsStartedAt;
    const slotStats: Record<string, StepCostEntry> = {};
    draftsSlotStatsRef = slotStats;
    const draftAnglesPool = deps.loadDraftAngles
      ? await deps.loadDraftAngles()
      : deps.generateDrafts
        ? undefined
        : await loadDraftAngles();

    flow.drafts = await withStepDeadline("drafts", STEP_TIMEOUTS.drafts, signal, async (sig) => {
      const tracked: ChatTempFn = async (m, t, slotLabel) => {
        const key = slotLabel ?? String(Object.keys(slotStats).length + 1);
        const slotStartedAt = Date.now();
        let slotTotalCost = 0;
        const addSlotCost = (c: number) => {
          if (Number.isFinite(c) && c >= 0) {
            slotTotalCost += c;
            trackCost("drafts")(c);
          }
        };
        try {
          const r = deps.chatTemp
            ? await deps.chatTemp(m, t, slotLabel)
            : await chatWithFallback(m, {
                case: "drafts",
                temperature: t,
                maxTokens: DRAFTS_MAX_TOKENS,
                signal: sig,
                slotLabel,
                onCost: addSlotCost,
              });
          if (deps.chatTemp) addSlotCost(r.cost ?? 0);
          slotStats[key] = buildStepCostEntry({
            totalCost: slotTotalCost,
            goodCost: r.cost ?? 0,
            model: r.model,
            fallback: r.fallback,
            attempts: (slotStats[key]?.attempts ?? 0) + 1,
            durationMs: Date.now() - slotStartedAt,
          });
          return r;
        } catch (err) {
          if (slotTotalCost > 0) {
            slotStats[key] = buildStepCostEntry({
              totalCost: slotTotalCost,
              goodCost: 0,
              attempts: (slotStats[key]?.attempts ?? 0) + 1,
              durationMs: Date.now() - slotStartedAt,
            });
          }
          throw err;
        }
      };
      return doDrafts(flow.cleanPrompt!, tracked, input.pillar, flow.generatedPostId!, draftAnglesPool);
    });
    await writePrompts(flow.generatedPostId!, { status: "drafted" });

    const slotEntries = Object.values(slotStats);
    const draftsTotalCost = Math.max(
      partialCosts.drafts ?? 0,
      slotEntries.reduce((sum, s) => sum + s.cost, 0),
    );
    const draftsGoodCost = slotEntries.reduce((sum, s) => sum + s.goodCost, 0);
    const draftsEntry: StepCostEntry = buildStepCostEntry({
      totalCost: draftsTotalCost,
      goodCost: draftsGoodCost,
      fallback: slotEntries.some((s) => s.fallback === true),
      attempts: slotEntries.reduce((sum, s) => sum + (s.attempts ?? 1), 0),
      durationMs: Date.now() - draftsStartedAt,
      slots: slotStats,
    });
    await recordCostOnce("drafts", draftsEntry);
    const legend = draftAnglesPool
      ? buildDraftLegend(draftAnglesPool)
      : (() => {
          const derived: Record<string, string[]> = {};
          for (const d of flow.drafts!) {
            for (const p of d.pillars) {
              const list = derived[p] ?? (derived[p] = []);
              if (d.angleId && !list.includes(d.angleId)) list.push(d.angleId);
            }
          }
          return derived;
        })();
    emit?.({
      type: "drafts",
      runId: flow.pipelineRunId!,
      legend,
      drafts: flow.drafts,
    });

    // ── G4/G5: Judge ──
    const judgeStartedAt = Date.now();
    let judgeModel: string | null = null;
    let judgeFallback = false;
    let judgeAttempts = 0;

    const judged = await withStepDeadline("judge", STEP_TIMEOUTS.judge, signal, async (sig) => {
      const baseJudge: ChatFn =
        deps.chat ??
        ((m) =>
          chatWithFallback(m, {
            temperature: 0,
            signal: sig,
            maxTokens: JUDGE_MAX_TOKENS,
            responseFormat: { type: "json_object" },
            onCost: trackCost("judge"),
          }));
      const trackedJudge: ChatFn = async (m) => {
        judgeAttempts += 1;
        const r = await baseJudge(m);
        if (deps.chat) trackCost("judge")(r.cost ?? 0);
        if (r.model) judgeModel = r.model;
        if (r.fallback) judgeFallback = true;
        return r;
      };
      if (deps.judge) {
        return deps.judge(flow.drafts!, trackedJudge);
      }
      const baseJudgeSummary: ChatFn =
        deps.chatJudgeSummary ??
        ((m) =>
          chatWithFallback(m, {
            case: "judge_summary",
            temperature: 0,
            signal: sig,
            maxTokens: JUDGE_SUMMARY_MAX_TOKENS,
            responseFormat: { type: "json_object" },
            onCost: trackCost("judge"),
          }));
      const trackedJudgeSummary: ChatFn = async (m) => {
        const r = await baseJudgeSummary(m);
        if (deps.chatJudgeSummary) trackCost("judge")(r.cost ?? 0);
        return r;
      };
      return judgeDrafts(flow.generatedPostId!, flow.drafts!, trackedJudge, {
        chatSummary: trackedJudgeSummary,
      });
    });
    flow.winner = judged.winner;
    await writePrompts(flow.generatedPostId!, { status: "judged" });

    // Сбой суммаризатора — non-fatal: шаг judge и пайплайн продолжают работу,
    // а его расход попадает в wastedCost, не обнуляя goodCost попарных шагов.
    if (judged.summaryError) {
      deps.onStepError?.(
        createStepError({
          step: "judge",
          message: `judge summary: ${judged.summaryError}`,
          fatal: false,
          attempts: judged.summaryAttempts,
          model: judged.summaryModel ?? null,
        }),
      );
    }

    // max: tracked видит невалидные попытки, judged.cost страхует DI-judge без chat-вызовов.
    const pairwiseGoodCost = judged.goodCost ?? judged.cost;
    const summaryTotalCost = judged.summaryCost ?? 0;
    const summaryGoodCost = judged.summaryGoodCost ?? 0;
    const judgeTotalCost = Math.max(partialCosts.judge ?? 0, judged.cost + summaryTotalCost);
    const judgeGoodCost = pairwiseGoodCost + summaryGoodCost;
    await recordCostOnce(
      "judge",
      buildStepCostEntry({
        totalCost: judgeTotalCost,
        goodCost: judgeGoodCost,
        model: judged.model ?? judgeModel,
        fallback: Boolean(judged.fallback ?? judgeFallback) || Boolean(judged.summaryFallback),
        attempts: (judged.attempts ?? judgeAttempts) + (judged.summaryAttempts ?? 0),
        durationMs: Date.now() - judgeStartedAt,
      }),
    );
    emit?.({
      type: "judge",
      runId: flow.pipelineRunId!,
      winnerLabel: judged.winner.label,
      promptFileVersion: judged.promptFileVersion,
      steps: judged.steps,
    });

    // G7: persist тела победителя (title дописывается позже, после Regeneration + Punctuation).
    await saveResult(flow.generatedPostId!, {
      body: flow.winner!.text,
      model: flow.winner!.model,
      fallback: flow.winner!.fallback,
      status: "done",
    });

    return {
      generatedPostId: flow.generatedPostId!,
      body: flow.winner!.text,
      model: flow.winner!.model,
      fallback: flow.winner!.fallback,
    };
  } catch (e) {
    // Частичная цена: накопленное по шагам с вызовами (recordCostOnce идемпотентен).
    for (const [step, cost] of Object.entries(partialCosts) as Array<[CostStep, number]>) {
      let entry: StepCostEntry;
      if (step === "drafts" && Object.keys(draftsSlotStatsRef).length > 0) {
        // При падении шага drafts целиком вся сумма (включая успевшие завершиться слоты)
        // уходит в wastedCost; слоты обнуляют goodCost для согласованности с родителем.
        const failedSlots: Record<string, StepCostEntry> = {};
        for (const [slotKey, slotEntry] of Object.entries(draftsSlotStatsRef)) {
          failedSlots[slotKey] = buildStepCostEntry({
            totalCost: slotEntry.cost,
            goodCost: 0,
            model: slotEntry.model,
            fallback: slotEntry.fallback,
            attempts: slotEntry.attempts,
            durationMs: slotEntry.durationMs,
          });
        }
        const slotsArr = Object.values(failedSlots);
        const total = Math.max(cost, slotsArr.reduce((s, e) => s + e.cost, 0));
        entry = buildStepCostEntry({
          totalCost: total,
          goodCost: 0,
          fallback: slotsArr.some((s) => s.fallback === true),
          attempts: slotsArr.reduce((s, e) => s + (e.attempts ?? 1), 0),
          durationMs: draftsStartedAtRef > 0 ? Date.now() - draftsStartedAtRef : undefined,
          slots: failedSlots,
        });
      } else {
        entry = buildStepCostEntry({ totalCost: cost, goodCost: 0 });
      }
      await recordCostOnce(step, entry).catch((ce) => {
        console.error(`[generation] не удалось записать частичную цену шага ${step}: ${(ce as Error).message}`);
      });
    }
    await writePrompts(flow.generatedPostId, { status: "failed" }).catch((we) => {
      console.error(`[generation] не удалось записать status=failed: ${(we as Error).message}`);
    });
    throw e;
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener("abort", onExternalAbort);
  }
}

export * from "./types/generation-flow.types";
export type { PromptFileRef };
