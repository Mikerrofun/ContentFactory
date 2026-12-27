// G2. cleaner как агент с diff: input → diff → applicator → guard (с ретраями).
// v3: cleaner видит только тело секции 01 (бандл) + EvalKit-контекст (метрики+reasoning);
// статику 00/02–09 не трогает. Из runGeneration получает assembledPrompt в памяти (без чтения из БД);
// fallback loadPromptDraft оставлен для изолированных запусков и старых тестов.
// chat уже = chatWithFallback (withRetry + fallback внутри); здесь без доп. ретрая.
// При исчерпании попыток guard — откат: { text: assembled, ok: false } (prompt не пишем).
// Возвращаем блоки правок + долю потери по 01 + версию промпт-файла + maxTokens (для UI).
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import { CLEANER_MAX_TOKENS, cleanerLossRatio } from "../../config/generation.config";
import { applyDiffBlocks } from "./applicator";
import { parseDiffBlocks } from "./diff";
import { checkGuard, checkInvariants } from "./guard";
import {
  extractBundleSectionBody,
  loadCleanerPrompt,
  loadPromptDraft,
  spliceBundleSectionBody,
  splitBundleBody,
} from "./input";
import { buildCleanerMessages } from "./prompt";
import { assertEvalContext } from "./types";
import type { CleanerDeps, CleanerResult, DiffBlock, EvalContext } from "./types";

export async function cleanPrompt(
  generatedPostId: string,
  chat: CleanerDeps["chat"],
  evalContext: EvalContext,
  deps: Partial<CleanerDeps> = {},
  anchorContext?: string,
): Promise<CleanerResult> {
  // Fail-fast без EvalKit — до загрузки и до первого LLM-вызова.
  assertEvalContext(evalContext);

  const loadDraft = deps.loadPromptDraft ?? loadPromptDraft;
  const loadMicro = deps.loadCleanerPrompt ?? loadCleanerPrompt;

  const [assembled, micro] = await Promise.all([
    deps.assembledPrompt !== undefined ? Promise.resolve(deps.assembledPrompt) : loadDraft(generatedPostId),
    loadMicro(),
  ]);
  const cleanerPrompt = micro.text;
  const version = micro.version;
  const bundleBody = extractBundleSectionBody(assembled);
  // Отделяем якорь от редактируемой части: applyDiffBlocks и checkGuard видят только editableBundle,
  // чтобы текст якоря оставался физически неприкосновенным при любых ответах модели.
  const { anchorPrefix, editableBundle } = splitBundleBody(bundleBody);
  const readOnlyAnchor = anchorContext?.trim() || anchorPrefix.trim() || undefined;

  let workingBundle = editableBundle;
  let allApplied: DiffBlock[] = [];
  let pendingRejected: DiffBlock[] | undefined;
  let lastError: string | null = null;
  let lastDiff: string | null = null;
  let model: string | null = null;
  let usedFallback = false;
  let attempts = 0;
  let goodCost = 0;

  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    attempts = attempt;
    const messages = buildCleanerMessages({
      anchorContext: readOnlyAnchor,
      bundleBody: workingBundle,
      evalContext,
      cleanerPrompt,
      error: lastError,
      lastDiff,
      rejectedBlocks: pendingRejected,
    });
    let raw: string;
    let callCost = 0;
    try {
      const llm = await chat(messages);
      raw = llm.text;
      callCost = llm.cost ?? 0;
      if (llm.model) model = llm.model;
      if (llm.fallback) usedFallback = true;
    } catch (e) {
      // Сбой LLM (пустой ответ/лимит/транспорт) НЕ роняет прогон — это неудачная попытка.
      // После исчерпания попыток cleaner откатится к assembled (ok=false).
      lastError = (e as Error).message.slice(0, 300);
      lastDiff = null;
      pendingRejected = undefined;
      continue;
    }

    const blocks = parseDiffBlocks(raw);
    const { text: cleanedBundle, rejected, applied, rejectedBlocks } = applyDiffBlocks(workingBundle, blocks);
    // Суммарные инварианты (якорь, длина <=30%, уникальные числа <=12%, пустые [ID]-заголовки)
    // всегда проверяются против ИСХОДНОГО editableBundle, чтобы потери не накапливались между ретраями.
    const invariants = checkInvariants(editableBundle, cleanedBundle);
    const guard = checkGuard(editableBundle, cleanedBundle, rejected, blocks.length);
    console.log(
      `[cleaner] попытка ${attempt}: rawLen=${raw.length} blocks=${blocks.length} applied=${applied.length} rejected=${rejected} savedApplied=${allApplied.length} guardOk=${guard.ok}${guard.reason ? ` reason=${guard.reason}` : ""}`,
    );

    // Ослабление: NO_CHANGES/пустой diff при шуме в EvalKit — не успех, а проваленная
    // попытка (если до этого ещё не было применено валидных блоков).
    const m = evalContext.metrics;
    const evalHasNoise = m.noise <= 1 || m.coherence <= 1;
    if (guard.ok && blocks.length === 0 && allApplied.length === 0 && evalHasNoise) {
      lastError = `модель вернула NO_CHANGES/пустой diff, хотя EvalKit указал шум (noise=${m.noise}, coherence=${m.coherence}, reasoning: ${evalContext.reasoning.noise}). Верни конкретные SEARCH/REPLACE блоки по дублям из reasoning: повторяющийся абзац — SEARCH целиком, REPLACE пусто.`;
      lastDiff = raw;
      pendingRejected = undefined;
      console.warn(`[cleaner] пустой diff при шуме eval — повторная попытка ${attempt + 1}`);
      continue;
    }

    if (guard.ok) {
      goodCost += callCost;
      allApplied = [...allApplied, ...applied];
      const fullCleanedBody = anchorPrefix + cleanedBundle;
      return {
        text: spliceBundleSectionBody(assembled, fullCleanedBody),
        ok: true,
        blocks: allApplied,
        percent: cleanerLossRatio(bundleBody, fullCleanedBody),
        version,
        maxTokens: CLEANER_MAX_TOKENS,
        model,
        fallback: usedFallback,
        attempts,
        goodCost,
        error: null,
      };
    }

    // Stateful-ретрай: если содержательные инварианты против исходного editableBundle ПРОШЛИ,
    // а провалилась только доля rejected (100% или >= 30%), сохраняем валидно применённые блоки
    // в workingBundle и в следующей попытке отдаём модели уже обновлённый бандл + только rejectedBlocks.
    if (invariants.ok && rejectedBlocks.length > 0) {
      if (applied.length > 0) {
        // Раунд применил валидные правки, оставшиеся в workingBundle — его вызов полезен.
        goodCost += callCost;
        workingBundle = cleanedBundle;
        allApplied = [...allApplied, ...applied];
      }
      pendingRejected = rejectedBlocks;
      lastError = guard.reason ?? "слишком высокая доля несовпавших SEARCH-блоков";
      lastDiff = null;
      continue;
    }

    // Провал содержательного инварианта (якорь/длина/цифры/пустой заголовок):
    // не фиксируем сломанные правки — workingBundle остаётся на последнем валидном состоянии.
    pendingRejected = undefined;
    lastError = guard.reason ?? "очистка не прошла guard";
    lastDiff = raw;
  }

  // Исчерпаны ретраи — откат на оригинальный assembled-промпт (сигнал ошибки: ok=false).
  return {
    text: assembled,
    ok: false,
    blocks: [],
    version,
    maxTokens: CLEANER_MAX_TOKENS,
    model,
    fallback: usedFallback,
    attempts,
    goodCost: 0,
    error: lastError,
  };
}
