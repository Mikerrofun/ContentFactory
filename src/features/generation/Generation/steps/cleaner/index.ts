// G2. cleaner как агент с diff: input → diff → applicator → guard (с ретраями).
// v3: cleaner видит только тело секции 01 (бандл) + EvalKit-контекст (метрики+reasoning);
// статику 00/02–09 не трогает. Промпт НЕ собираем заново — читаем promptDraft из БД,
// извлекаем тело 01, после правок сплайсим его обратно (вне 01 — байт-в-байт).
// chat уже = chatWithFallback (withRetry + fallback внутри); здесь без доп. ретрая.
// При исчерпании попыток guard — откат: { text: assembled, ok: false } (prompt не пишем).
// Возвращаем блоки правок + долю потери по 01 + версию промпт-файла + maxTokens (для UI).
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import { CLEANER_MAX_TOKENS, cleanerLossRatio } from "../../config/generation.config";
import { applyDiffBlocks } from "./applicator";
import { parseDiffBlocks } from "./diff";
import { checkGuard } from "./guard";
import {
  extractBundleSectionBody,
  loadCleanerPrompt,
  loadPromptDraft,
  spliceBundleSectionBody,
  splitBundleBody,
} from "./input";
import { buildCleanerMessages } from "./prompt";
import { assertEvalContext } from "./types";
import type { CleanerDeps, CleanerResult, EvalContext } from "./types";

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

  const [assembled, micro] = await Promise.all([loadDraft(generatedPostId), loadMicro()]);
  const cleanerPrompt = micro.text;
  const version = micro.version;
  const bundleBody = extractBundleSectionBody(assembled);
  // Отделяем якорь от редактируемой части: applyDiffBlocks и checkGuard видят только editableBundle,
  // чтобы текст якоря оставался физически неприкосновенным при любых ответах модели.
  const { anchorPrefix, editableBundle } = splitBundleBody(bundleBody);
  const readOnlyAnchor = anchorContext?.trim() || anchorPrefix.trim() || undefined;

  let lastError: string | null = null;
  let lastDiff: string | null = null;

  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    const messages = buildCleanerMessages({
      anchorContext: readOnlyAnchor,
      bundleBody: editableBundle,
      evalContext,
      cleanerPrompt,
      error: lastError,
      lastDiff,
    });
    let raw: string;
    try {
      const llm = await chat(messages);
      raw = llm.text;
    } catch (e) {
      // Сбой LLM (пустой ответ/лимит/транспорт) НЕ роняет прогон — это неудачная попытка.
      // После исчерпания попыток cleaner откатится к assembled (ok=false).
      lastError = (e as Error).message.slice(0, 300);
      lastDiff = null;
      continue;
    }

    const blocks = parseDiffBlocks(raw);
    const { text: cleanedBundle, rejected, applied } = applyDiffBlocks(editableBundle, blocks);
    const guard = checkGuard(editableBundle, cleanedBundle, rejected, blocks.length);
    console.log(
      `[cleaner] попытка ${attempt}: rawLen=${raw.length} blocks=${blocks.length} applied=${applied.length} rejected=${rejected} guardOk=${guard.ok}${guard.reason ? ` reason=${guard.reason}` : ""}`,
    );

    // Ослабление: NO_CHANGES/пустой diff при шуме в EvalKit — не успех, а проваленная
    // попытка: модель обязана вернуть хотя бы блоки по reasoning. Иначе cleaner молча
    // пропускает дубли, которые судья уже нашёл (видели в логе out=10 chars).
    const m = evalContext.metrics;
    const evalHasNoise = m.noise <= 1 || m.coherence <= 1;
    if (guard.ok && blocks.length === 0 && evalHasNoise) {
      lastError = `модель вернула NO_CHANGES/пустой diff, хотя EvalKit указал шум (noise=${m.noise}, coherence=${m.coherence}, reasoning: ${evalContext.reasoning.noise}). Верни конкретные SEARCH/REPLACE блоки по дублям из reasoning: повторяющийся абзац — SEARCH целиком, REPLACE пусто.`;
      lastDiff = raw;
      console.warn(`[cleaner] пустой diff при шуме eval — повторная попытка ${attempt + 1}`);
      continue;
    }

    if (guard.ok) {
      const fullCleanedBody = anchorPrefix + cleanedBundle;
      return {
        text: spliceBundleSectionBody(assembled, fullCleanedBody),
        ok: true,
        blocks: applied,
        percent: cleanerLossRatio(bundleBody, fullCleanedBody),
        version,
        maxTokens: CLEANER_MAX_TOKENS,
      };
    }

    lastError = guard.reason ?? "очистка не прошла guard";
    lastDiff = raw;
  }

  // Исчерпаны ретраи — откат на оригинальный assembled-промпт (сигнал ошибки: ok=false).
  return { text: assembled, ok: false, blocks: [], version, maxTokens: CLEANER_MAX_TOKENS };
}
