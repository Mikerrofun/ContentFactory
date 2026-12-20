// Шаг 4b: привязка правок к абзацам, проверка уникальности, пересечений,
// дифференцированные гварды (word-guard vs Number-Lock/локальность) и применение.
import {
  parseParagraphLabel,
  splitParagraphs,
} from "@/features/validation/Validation/steps/analyst/metrics";
import { numberTokens } from "@/shared/lib/number-tokens";
import { applyPunctuationEdits } from "@/shared/lib/punctuation/apply-edits";
import {
  ORTHOGRAPHY_MAX_DISTANCE_RATIO,
  ORTHOGRAPHY_MAX_WORD_COUNT_DELTA,
  ORTHOGRAPHY_MIN_EDIT_DISTANCE_ALLOWANCE,
} from "../config/punctuation.config";
import type {
  PunctuationEdit,
  PunctuationRejectReason,
  RawLlmPunctuationEdit,
} from "../types/punctuation.types";

const LETTER_OR_DIGIT_RE = /[\p{L}\p{N}]/u;
const SENTENCE_END_RE = /[.!?…]/;
const UNICODE_DASH_RE = /[—–―−]/g;
// Любое тире (—, –, ―, −) или отдельный дефис не внутри слова/диапазона (чтобы не блокировать «из-за», «всё-таки», «3-5»).
const DASH_TOKEN_RE = /[—–―−]|(?<![\p{L}\p{N}])-(?![\p{L}\p{N}])/gu;

export function addsDash(find: string, replace: string): boolean {
  const findDashCount = find.match(DASH_TOKEN_RE)?.length ?? 0;
  const replaceDashCount = replace.match(DASH_TOKEN_RE)?.length ?? 0;
  if (replaceDashCount > findDashCount) return true;

  const findUnicodeCount = find.match(UNICODE_DASH_RE)?.length ?? 0;
  const replaceUnicodeCount = replace.match(UNICODE_DASH_RE)?.length ?? 0;
  return replaceUnicodeCount > findUnicodeCount;
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) {
    if (!b.has(value)) return false;
  }
  return true;
}

function extractCharsWithBoundary(text: string): Array<{ ch: string; afterSentEnd: boolean }> {
  const out: Array<{ ch: string; afterSentEnd: boolean }> = [];
  let sawSentEnd = false;
  for (const ch of text) {
    if (LETTER_OR_DIGIT_RE.test(ch)) {
      out.push({ ch, afterSentEnd: sawSentEnd });
      sawSentEnd = false;
    } else if (SENTENCE_END_RE.test(ch)) {
      sawSentEnd = true;
    }
  }
  return out;
}

// Строгий word-guard для category="punctuation": буквы и цифры должны совпадать 1-в-1,
// а смена регистра допустима только на границе предложения после ".", "!", "?", "…".
export function passesPunctuationWordGuard(find: string, replace: string): boolean {
  const left = extractCharsWithBoundary(find);
  const right = extractCharsWithBoundary(replace);
  if (left.length !== right.length) return false;

  for (let i = 0; i < left.length; i += 1) {
    if (left[i].ch === right[i].ch) continue;
    if (left[i].ch.toLowerCase() !== right[i].ch.toLowerCase()) return false;
    if (!left[i].afterSentEnd && !right[i].afterSentEnd) return false;
  }

  return true;
}

function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }

  return prev[b.length];
}

// Орфографический гвард: Number-Lock + ограничение изменения числа слов + локальность
// Левенштейна по изменённому ядру фразы (отсекает синонимы и перефразирование).
export function passesOrthographyGuard(
  find: string,
  replace: string,
): { ok: true } | { ok: false; reason: PunctuationRejectReason; detail: string } {
  if (!setsEqual(numberTokens(find), numberTokens(replace))) {
    return {
      ok: false,
      reason: "number_lock",
      detail: "изменены числа в орфографической правке",
    };
  }

  const findWords = tokenizeWords(find);
  const replaceWords = tokenizeWords(replace);
  if (Math.abs(findWords.length - replaceWords.length) > ORTHOGRAPHY_MAX_WORD_COUNT_DELTA) {
    return {
      ok: false,
      reason: "orthography_too_far",
      detail: `слишком большое изменение числа слов (${findWords.length} → ${replaceWords.length})`,
    };
  }

  // Снимаем совпадающий префикс/суффикс слов, чтобы длина длинного контекстного find
  // не раздувала допустимое расстояние для замены одного слова на синоним.
  let prefix = 0;
  const minLen = Math.min(findWords.length, replaceWords.length);
  while (prefix < minLen && findWords[prefix] === replaceWords[prefix]) prefix += 1;

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    findWords[findWords.length - 1 - suffix] === replaceWords[replaceWords.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const findCore = findWords.slice(prefix, findWords.length - suffix).join(" ");
  const replaceCore = replaceWords.slice(prefix, replaceWords.length - suffix).join(" ");
  const dist = levenshtein(findCore, replaceCore);
  const maxCoreLen = Math.max(findCore.length, replaceCore.length);
  const maxAllowed = Math.max(
    ORTHOGRAPHY_MIN_EDIT_DISTANCE_ALLOWANCE,
    Math.ceil(maxCoreLen * ORTHOGRAPHY_MAX_DISTANCE_RATIO),
  );

  if (dist > maxAllowed) {
    return {
      ok: false,
      reason: "orthography_too_far",
      detail: `правка слишком далека от оригинала (dist=${dist}, limit=${maxAllowed})`,
    };
  }

  return { ok: true };
}

export interface ApplyAndGuardResult {
  correctedText: string;
  appliedEdits: PunctuationEdit[];
  rejectedEdits: PunctuationEdit[];
  // Доля отклонённых правок в текущей попытке (0..1); при >= 0.3 запускаем stateful-ретрай.
  rejectedRatio: number;
  // true, если LLM прислала непустой массив edits, но ни одна правка не прошла валидацию.
  allRejected: boolean;
  rejectionSummary: string | null;
}

export function applyAndGuardEdits(
  textAfterRules: string,
  rawEdits: RawLlmPunctuationEdit[],
  round = 1,
): ApplyAndGuardResult {
  if (rawEdits.length === 0) {
    return {
      correctedText: textAfterRules,
      appliedEdits: [],
      rejectedEdits: [],
      rejectedRatio: 0,
      allRejected: false,
      rejectionSummary: null,
    };
  }

  const paragraphs = splitParagraphs(textAfterRules);
  const appliedByParagraph = new Map<number, Array<{ start: number; end: number }>>();
  const appliedEdits: PunctuationEdit[] = [];
  const rejectedEdits: PunctuationEdit[] = [];
  const rejectDetails: string[] = [];

  const reject = (raw: RawLlmPunctuationEdit, reason: PunctuationRejectReason, detail: string) => {
    rejectedEdits.push({
      paragraph: raw.paragraph,
      source: "llm",
      category: raw.category,
      status: "rejected",
      find: raw.find,
      replace: raw.replace,
      reason: raw.reason,
      round,
      rejectReason: reason,
      rejectDetail: detail,
    });
    rejectDetails.push(`${raw.paragraph} [${reason}]: ${detail}`);
  };

  for (const raw of rawEdits) {
    const pNum = parseParagraphLabel(raw.paragraph);
    if (!pNum || pNum > paragraphs.length) {
      reject(raw, "invalid_paragraph", `абзац "${raw.paragraph}" вне диапазона 1..${paragraphs.length}`);
      continue;
    }

    if (!raw.find) {
      reject(raw, "empty_find", "пустой фрагмент find");
      continue;
    }

    if (raw.find === raw.replace) {
      reject(raw, "noop", "find совпадает с replace");
      continue;
    }

    const paragraphText = paragraphs[pNum - 1];
    const start = paragraphText.indexOf(raw.find);
    if (start === -1) {
      reject(raw, "not_found", "фрагмент find не найден в указанном абзаце");
      continue;
    }
    if (paragraphText.indexOf(raw.find, start + 1) !== -1) {
      reject(raw, "ambiguous", "фрагмент find встречается в абзаце более одного раза");
      continue;
    }

    const end = start + raw.find.length;

    if (addsDash(raw.find, raw.replace)) {
      reject(raw, "dash_added", "добавление новых тире запрещено (допустимы только внутрисловные дефисы)");
      continue;
    }

    if (raw.category === "punctuation") {
      if (!passesPunctuationWordGuard(raw.find, raw.replace)) {
        reject(raw, "word_guard", "пунктуационная правка изменила буквы, цифры или регистр вне границы предложения");
        continue;
      }
    } else {
      const orthoCheck = passesOrthographyGuard(raw.find, raw.replace);
      if (!orthoCheck.ok) {
        reject(raw, orthoCheck.reason, orthoCheck.detail);
        continue;
      }
    }

    const ranges = appliedByParagraph.get(pNum) ?? [];
    const overlaps = ranges.some((r) => start < r.end && end > r.start);
    if (overlaps) {
      reject(raw, "overlap", "пересечение с уже принятой правкой в этом же абзаце");
      continue;
    }

    ranges.push({ start, end });
    appliedByParagraph.set(pNum, ranges);
    appliedEdits.push({
      paragraph: `P${pNum}`,
      source: "llm",
      category: raw.category,
      status: "applied",
      find: raw.find,
      replace: raw.replace,
      reason: raw.reason,
      start,
      end,
      round,
    });
  }

  const correctedText =
    appliedEdits.length > 0
      ? applyPunctuationEdits(textAfterRules, { edits: appliedEdits })
      : textAfterRules;

  const rejectedRatio = rawEdits.length > 0 ? rejectedEdits.length / rawEdits.length : 0;
  const allRejected = rawEdits.length > 0 && appliedEdits.length === 0;
  return {
    correctedText,
    appliedEdits,
    rejectedEdits,
    rejectedRatio,
    allRejected,
    rejectionSummary: rejectDetails.length > 0 ? rejectDetails.join("; ") : null,
  };
}
