// Шаг аналитика: один LLM-вызов на попытку + validate-retry цикл (паттерн судьи).
// Температура 0 (сборка чата — в оркестраторе): дельта между раундами должна измерять
// правку редактора, а не шум модели. Паспорт — evidence, не истина и не вердикт.
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import { extractJsonObject as sharedExtractJsonObject } from "@/shared/lib/extract-json";
import { createStepError } from "@/shared/lib/step-errors";
import { loadAnalystPrompt } from "./input";
import { computePassportMetrics, splitParagraphs } from "./metrics";
import { buildAnalystMessages } from "./prompt";
import { validateAnalystAnswer, buildQuoteIndex } from "./validate";
import { augmentNumbers } from "./numbers-augment";
import { MIN_CLAIMS_PER_PARAGRAPH } from "../../config/validation.config";
import type { AnalystDeps, AnalystInput, AnalystResult } from "./types";
import type { MarkerRule } from "@/scripts/chunking/lib/markers/regex-markers";

export async function analyzeText(
  input: AnalystInput,
  chat: AnalystDeps["chat"],
  deps: AnalystDeps = {},
  markerRules: MarkerRule[] = [],
): Promise<AnalystResult> {
  if (!chat) throw new Error("analyst: chat обязателен");
  const loadPrompt = deps.loadAnalystPrompt ?? loadAnalystPrompt;
  const extract = deps.extractJsonObject ?? sharedExtractJsonObject;
  const { text: systemText, version: promptVersion } = await loadPrompt();

  const paragraphs = splitParagraphs(input.text);
  const metrics = computePassportMetrics(input.text, markerRules);
  const quoteIndex = buildQuoteIndex(input.text);

  let lastError: string | null = null;
  let lastDropped = 0;
  let totalCost = 0;
  let model = "";
  let usedFallback = false;

  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    const messages = buildAnalystMessages(input, systemText, lastError);
    const llm = await chat(messages);
    totalCost += llm.cost ?? 0;
    if (llm.model) model = llm.model;
    if (llm.fallback) usedFallback = true;

    const jsonText = extract(llm.text);
    if (!jsonText) {
      lastError = "ответ не содержит JSON-объект паспорта";
      console.warn(`[validation/analyst] попытка ${attempt}: ${lastError}`);
      deps.onStepError?.(
        createStepError({
          step: "analyst",
          code: "parse_schema_error",
          attempts: attempt,
          message: lastError,
          fatal: attempt === RETRY_DEFAULTS.validateAttempts,
          model: model || null,
        }),
      );
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      lastError = "JSON паспорта не парсится";
      console.warn(`[validation/analyst] попытка ${attempt}: ${lastError}`);
      deps.onStepError?.(
        createStepError({
          step: "analyst",
          code: "parse_schema_error",
          attempts: attempt,
          message: lastError,
          fatal: attempt === RETRY_DEFAULTS.validateAttempts,
          model: model || null,
        }),
      );
      continue;
    }
    const verdict = validateAnalystAnswer(parsed, input.text, paragraphs.length, quoteIndex);
    lastDropped = verdict.droppedQuotes;
    if (verdict.ok) {
      // Тонкий паспорт (v3): утверждений меньше 90% от числа абзацев — попытка неполная.
      // До последней попытки повторяем с подсказкой; на последней принимаем как есть.
      const thin = verdict.value.claims.length < paragraphs.length * MIN_CLAIMS_PER_PARAGRAPH;
      if (thin && attempt < RETRY_DEFAULTS.validateAttempts) {
        lastError = `в реестре claims всего ${verdict.value.claims.length} записей на ${paragraphs.length} абзацев: пропущены самостоятельные утверждения текста. Перепиши паспорт, включив каждое утверждение отдельной записью.`;
        console.warn(`[validation/analyst] попытка ${attempt}: тонкий паспорт (${lastError})`);
        deps.onStepError?.(
          createStepError({
            step: "analyst",
            code: "guard_rejected",
            attempts: attempt,
            message: lastError,
            fatal: false,
            model: model || null,
          }),
        );
        continue;
      }
      // Кодовый блок metrics заменяет модельный целиком; chars перезаписывает код.
      const charsByIndex = new Map(metrics.paragraphs.map((p, i) => [i + 1, p.chars]));
      const passportParagraphs = verdict.value.paragraphs.map((p) => ({
        ...p,
        chars: charsByIndex.get(p.index) ?? 0,
      }));
      // Id claims перенумеровываем кодом C1..Cn по порядку чтения: якоря для чекеров
      // (groundedness сверяет по id, синтезатор сводит по id) не должны зависеть от нумерации модели.
      const renumberedClaims = verdict.value.claims.map((c, i) => ({ ...c, id: `C${i + 1}` }));
      // Кодовый добор чисел (v3): длительности словами/цифрами, которых модель не зарегистрировала.
      const augmentedNumbers = augmentNumbers(input.text, verdict.value.numbers);
      return {
        passport: { ...verdict.value, paragraphs: passportParagraphs, claims: renumberedClaims, numbers: augmentedNumbers, metrics },
        model,
        fallback: usedFallback,
        cost: totalCost,
        goodCost: llm.cost ?? 0,
        promptVersion,
        attempts: attempt,
        droppedQuotes: verdict.droppedQuotes,
      };
    }
    lastError = verdict.error;
    console.warn(`[validation/analyst] попытка ${attempt}: невалидный паспорт — ${verdict.error}`);
    deps.onStepError?.(
      createStepError({
        step: "analyst",
        code: "parse_schema_error",
        attempts: attempt,
        message: verdict.error,
        fatal: attempt === RETRY_DEFAULTS.validateAttempts,
        model: model || null,
      }),
    );
  }

  throw new Error(`analyst: не удалось получить валидный паспорт после ${RETRY_DEFAULTS.validateAttempts} попыток (${lastError ?? "—"}; droppedQuotes=${lastDropped}, cost=${totalCost})`);
}
