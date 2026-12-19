// Pre-Flight Guards перегенерации: чистота формы, факт правки, коридор длины и Number-Lock.
import { numberTokens } from "@/shared/lib/number-tokens";
import type { SynthesizedIssue } from "@/features/validation/Validation/steps/synthesizer/types";
import { REGENERATOR_MAX_LEN_DELTA } from "../config/regeneration.config";

export type RegenerationGuardResult =
  | { ok: true }
  | { ok: false; reason: string };

const PARAGRAPH_PREFIX_RE = /^\s*\[P\d+\]/m;
const MARKDOWN_FENCE_RE = /```/;
const CHAT_INTRO_RE =
  /^\s*(?:вот\s+(?:исправленн|обновл[её]нн|переписанн|итогов|готов)|исправленн(?:ый|ая)\s+(?:текст|пост)|обновл[её]нн(?:ый|ая)\s+(?:текст|пост)|(?:конечно|хорошо|готово)\s*[,!:]\s*вот(?![а-яёa-z0-9]))/i;

function normalizeForComparison(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
}

export function checkRegenerationGuards(params: {
  oldText: string;
  regeneratedText: string;
  issues: readonly SynthesizedIssue[];
  hasGroundednessIssues: boolean;
  factContext: string | null;
}): RegenerationGuardResult {
  const { oldText, regeneratedText, issues, hasGroundednessIssues, factContext } = params;

  // 1. Чистота формы: без [P1]..[Pn], без markdown-фенсов и чат-вводок.
  if (PARAGRAPH_PREFIX_RE.test(regeneratedText)) {
    return {
      ok: false,
      reason: "в тексте остались технические префиксы абзацев [P1]..[Pn] — убери их полностью",
    };
  }
  if (MARKDOWN_FENCE_RE.test(regeneratedText)) {
    return {
      ok: false,
      reason: "внутри <regenerated_post> обнаружены markdown-фенсы (```) — верни чистый текст поста",
    };
  }
  if (CHAT_INTRO_RE.test(regeneratedText) && !CHAT_INTRO_RE.test(oldText)) {
    return {
      ok: false,
      reason: "внутри <regenerated_post> обнаружена чат-вводка («Вот исправленный текст:» и т.п.) — оставь только чистый пост",
    };
  }

  // 2. Факт правки: при серьёзных или подтверждённых замечаниях текст обязан измениться.
  const requiresEdit = issues.some((i) => i.severity !== "low" || i.agreedByBoth);
  if (requiresEdit && normalizeForComparison(regeneratedText) === normalizeForComparison(oldText)) {
    return {
      ok: false,
      reason: "текст не изменился несмотря на наличие обязательных замечаний (severity !== low или agreedByBoth === true)",
    };
  }

  // 3. Коридор длины: отклонение не превышает ±REGENERATOR_MAX_LEN_DELTA (±35%).
  if (oldText.length > 0) {
    const delta = Math.abs(regeneratedText.length - oldText.length) / oldText.length;
    if (delta > REGENERATOR_MAX_LEN_DELTA) {
      const pct = Math.round(delta * 100);
      const maxPct = Math.round(REGENERATOR_MAX_LEN_DELTA * 100);
      return {
        ok: false,
        reason: `длина текста отклонилась на ${pct}% (допустимо ±${maxPct}%, было ${oldText.length}, стало ${regeneratedText.length})`,
      };
    }
  }

  // 4. Number-Lock: когда замечаний groundedness нет, новые числа вне исходного поста и фактуры запрещены.
  if (!hasGroundednessIssues) {
    const allowed = numberTokens(oldText);
    if (factContext) {
      for (const tok of numberTokens(factContext)) allowed.add(tok);
    }
    const invented: string[] = [];
    for (const tok of numberTokens(regeneratedText)) {
      if (!allowed.has(tok)) invented.push(tok);
    }
    if (invented.length > 0) {
      return {
        ok: false,
        reason: `Number-Lock: в тексте появились новые цифры, отсутствующие в исходнике и контексте: [${invented.join(", ")}]`,
      };
    }
  }

  return { ok: true };
}
