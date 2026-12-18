// Чистая валидация сырого ответа аналитика (§3.4): форма, не смысл.
// Проверяет: обязательные блоки, закрытые enum, гигиену цитат, границы paragraphIndex.
// Битые цитаты не отклоняют паспорт целиком: блок отбрасывается и считается в droppedQuotes;
// ретрай нужен только когда пустым оказался обязательный блок или сломана форма.
import { CLAIM_TYPES, NUMBER_KINDS, REPETITION_KINDS, TIMELINE_KINDS } from "../../config/validation.config";
import { buildParagraphSpans, parseParagraphLabel, type ParagraphSpan } from "./metrics";
import type {
  ClaimRecord,
  NumberRecord,
  ParagraphPassport,
  RepetitionRecord,
  SuspiciousRecord,
  TextPassport,
  TimelineRecord,
  TitleBlock,
  TransitionsBlock,
  VoiceObservation,
} from "./types";

export type AnalystValidation =
  | { ok: true; value: Omit<TextPassport, "metrics">; droppedQuotes: number }
  | { ok: false; error: string; droppedQuotes: number };

type Raw = Record<string, unknown>;

const CLAIM_SET = new Set<string>(CLAIM_TYPES);
const NUMBER_SET = new Set<string>(NUMBER_KINDS);
const TIMELINE_SET = new Set<string>(TIMELINE_KINDS);
const REPETITION_SET = new Set<string>(REPETITION_KINDS);

function isRecord(v: unknown): v is Raw {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asArray(v: unknown): unknown[] | null {
  return Array.isArray(v) ? v : null;
}

function asString(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function inRange(idx: unknown, paragraphCount: number): idx is number {
  return typeof idx === "number" && Number.isInteger(idx) && idx >= 0 && idx < paragraphCount;
}

// Дословная цитата должна встретиться в проверяемом тексте как есть.
const CAUSE_CONNECTORS = [
  "поэтому", "потому что", "так как", "благодаря этому", "из-за этого", "из-за того",
  "вследствие", "в результате", "привело к", "привёл к", "следовательно", "значит",
] as const;

function hasCauseConnector(quotes: string[]): boolean {
  const joined = quotes.join(" ").toLowerCase();
  return CAUSE_CONNECTORS.some((c) => joined.includes(c));
}

function quoteOk(text: string, quote: string): boolean {
  return quote.length > 0 && text.includes(quote);
}

// --- Привязка цитат v3: модель часто пересказывает цитату вместо дословной. ---
// Нормализуем пробелы/переносы, ё->е, кавычки и тире с обеих сторон; если нормализованная
// цитата встречается в нормализованном тексте ровно один раз — возвращаем точный фрагмент
// исходного текста (по индексам нормализованной строки). Неоднозначно/не найдено -> null (дроп).
const QUOTE_NORMALIZE_MAP = new Map<string, string>([
  ["ё", "е"], ["Ё", "Е"],
  ["«", '"'], ["»", '"'], ["“", '"'], ["”", '"'], ["„", '"'], ["‚", "'"], ["‘", "'"], ["’", "'"],
  ["—", "-"], ["–", "-"], ["‐", "-"],
  [" ", " "], ["	", " "],
]);

function normalizeWithMap(text: string): { norm: string; map: number[] } {
  let norm = "";
  const map: number[] = [];
  let prevSpace = true;
  for (let i = 0; i < text.length; i += 1) {
    const ch = QUOTE_NORMALIZE_MAP.get(text[i]) ?? text[i];
    if (/\s/.test(ch)) {
      if (prevSpace) continue;
      norm += " ";
      map.push(i);
      prevSpace = true;
      continue;
    }
    norm += ch;
    map.push(i);
    prevSpace = false;
  }
  // Отрезаем хвостовой пробел, если был.
  if (norm.endsWith(" ")) { norm = norm.slice(0, -1); map.pop(); }
  return { norm, map };
}

export interface QuoteIndex {
  norm: string;
  map: number[];
  spans: ParagraphSpan[];
}

export interface ResolvedQuoteSpan {
  quote: string;
  start: number;
  end: number;
  paragraph: string;
}

export function buildQuoteIndex(sourceText: string): QuoteIndex {
  const { norm, map } = normalizeWithMap(sourceText);
  return { norm, map, spans: buildParagraphSpans(sourceText) };
}

function paragraphLabelForOffset(spans: ParagraphSpan[], offset: number): string {
  if (spans.length === 0) return "P1";
  const hit = spans.find((s) => offset < s.end) ?? spans[spans.length - 1];
  return hit.label;
}

function findQuoteInRange(
  sourceText: string,
  rangeStart: number,
  rangeEnd: number,
  rawQuote: string,
  spans: ParagraphSpan[],
): ResolvedQuoteSpan | null {
  const slice = sourceText.slice(rangeStart, rangeEnd);
  const exactIdx = slice.indexOf(rawQuote);
  if (exactIdx !== -1) {
    const start = rangeStart + exactIdx;
    const end = start + rawQuote.length;
    return { quote: sourceText.slice(start, end), start, end, paragraph: paragraphLabelForOffset(spans, start) };
  }
  const trimmed = rawQuote.trim();
  if (trimmed !== rawQuote) {
    const trimmedIdx = slice.indexOf(trimmed);
    if (trimmedIdx !== -1) {
      const start = rangeStart + trimmedIdx;
      const end = start + trimmed.length;
      return { quote: sourceText.slice(start, end), start, end, paragraph: paragraphLabelForOffset(spans, start) };
    }
  }
  const { norm: nq } = normalizeWithMap(trimmed);
  if (!nq) return null;
  const sliceNorm = normalizeWithMap(slice);
  const hay = sliceNorm.norm.toLowerCase();
  const needle = nq.toLowerCase();
  const first = hay.indexOf(needle);
  if (first === -1) return null;
  const startInSlice = sliceNorm.map[first];
  const endInSlice = sliceNorm.map[first + needle.length - 1];
  if (startInSlice === undefined || endInSlice === undefined) return null;
  const start = rangeStart + startInSlice;
  const end = rangeStart + endInSlice + 1;
  return { quote: sourceText.slice(start, end), start, end, paragraph: paragraphLabelForOffset(spans, start) };
}

// Привязка цитаты с возвратом абсолютных координат [start, end) и фактического абзаца "P1".."Pn".
// Если задан валидный paragraphHint — ищем сначала внутри границ этого абзаца (даже если та же
// фраза повторяется в других абзацах текста); при промахе или отсутствии подсказки — мягкий фолбэк
// по всему тексту (уникальное точное вхождение -> уникальное нормализованное вхождение).
export function resolveQuoteWithSpan(
  index: QuoteIndex,
  sourceText: string,
  rawQuote: string,
  paragraphHint?: string | null,
): ResolvedQuoteSpan | null {
  if (!rawQuote || !rawQuote.trim()) return null;
  const spans = index.spans;

  const hintedNum = parseParagraphLabel(paragraphHint);
  if (hintedNum !== null && hintedNum >= 1 && hintedNum <= spans.length) {
    const pSpan = spans[hintedNum - 1];
    const inParagraph = findQuoteInRange(sourceText, pSpan.start, pSpan.end, rawQuote, spans);
    if (inParagraph) return inParagraph;
  }

  // Без валидного попадания в paragraphHint требуем уникальность и в точном фолбэке:
  // иначе повторяющаяся цитата молча привяжется к первому вхождению в тексте.
  const exactIdx = sourceText.indexOf(rawQuote);
  if (exactIdx !== -1) {
    if (sourceText.indexOf(rawQuote, exactIdx + 1) !== -1) return null;
    const end = exactIdx + rawQuote.length;
    return { quote: rawQuote, start: exactIdx, end, paragraph: paragraphLabelForOffset(spans, exactIdx) };
  }

  const { norm: nq } = normalizeWithMap(rawQuote.trim());
  if (!nq) return null;
  // Нормализация регистра для поиска привязки (сам фрагмент берём из оригинала).
  const hay = index.norm.toLowerCase();
  const needle = nq.toLowerCase();
  const first = hay.indexOf(needle);
  if (first === -1) return null;
  const second = hay.indexOf(needle, first + 1);
  if (second !== -1) return null; // неоднозначно без валидного paragraphHint — не гадаем
  const startOrig = index.map[first];
  const endOrig = index.map[first + needle.length - 1];
  if (startOrig === undefined || endOrig === undefined) return null;
  const end = endOrig + 1;
  return {
    quote: sourceText.slice(startOrig, end),
    start: startOrig,
    end,
    paragraph: paragraphLabelForOffset(spans, startOrig),
  };
}

export function resolveQuote(
  index: QuoteIndex,
  sourceText: string,
  rawQuote: string,
  paragraphHint?: string | null,
): string | null {
  return resolveQuoteWithSpan(index, sourceText, rawQuote, paragraphHint)?.quote ?? null;
}

function quoteOkResolved(index: QuoteIndex, sourceText: string, quote: string): boolean {
  return resolveQuote(index, sourceText, quote) !== null;
}

export function validateAnalystAnswer(
  raw: unknown,
  sourceText: string,
  paragraphCount: number,
  hasTitle: boolean,
  quoteIndex?: QuoteIndex,
): AnalystValidation {
  const qIndex = quoteIndex ?? buildQuoteIndex(sourceText);
  const resolveQ = (q: string): string | null => resolveQuote(qIndex, sourceText, q);
  // Передаём paragraphHint (1-based) из индекса модели и возвращаем фактический 0-based абзац:
  // это снимает неоднозначность повторяющихся цитат и автоматически исправляет сдвиги индексации.
  const resolveAt = (q: string, zeroBasedIdx: number): { quote: string; paragraphIndex: number } | null => {
    const resolved = resolveQuoteWithSpan(qIndex, sourceText, q, `P${zeroBasedIdx + 1}`);
    if (!resolved) return null;
    const pNum = parseParagraphLabel(resolved.paragraph);
    const actualIdx = pNum !== null && pNum >= 1 && pNum <= paragraphCount ? pNum - 1 : zeroBasedIdx;
    return { quote: resolved.quote, paragraphIndex: actualIdx };
  };
  let droppedQuotes = 0;
  const fail = (error: string): AnalystValidation => ({ ok: false, error, droppedQuotes });

  if (!isRecord(raw)) return fail("ответ аналитика не является JSON-объектом");

  const summary = asString(raw.summary);
  if (!summary) return fail("отсутствует обязательный блок summary");

  // --- paragraphs: структура от LLM, chars перезапишет код ---
  const rawParagraphs = asArray(raw.paragraphs);
  if (!rawParagraphs) return fail("paragraphs должен быть массивом");
  const paragraphs: ParagraphPassport[] = [];
  for (const item of rawParagraphs) {
    if (!isRecord(item)) return fail("paragraphs[]: запись не объект");
    const index = item.index;
    const fn = asString(item.function);
    if (typeof index !== "number" || !Number.isInteger(index) || index < 1 || index > paragraphCount) {
      return fail("paragraphs[].index вне фактического числа абзацев");
    }
    if (!fn) return fail("paragraphs[].function должен быть строкой");
    const link = item.linkToNeighbor;
    if (link !== null && link !== undefined && typeof link !== "string") {
      return fail("paragraphs[].linkToNeighbor должен быть строкой или null");
    }
    paragraphs.push({ index, function: fn, linkToNeighbor: typeof link === "string" ? link : null, chars: 0 });
  }
  paragraphs.sort((a, b) => a.index - b.index);
  // Строго: карта абзацев полная — ровно одна запись на каждый абзац, index = 1..paragraphCount.
  // Неполная карта = retry, а не «наблюдаемость»: паспорт без абзаца теряет его evidence.
  if (paragraphs.length !== paragraphCount) {
    return fail(`paragraphs: получено ${paragraphs.length} записей при ${paragraphCount} абзацах`);
  }
  for (let i = 0; i < paragraphs.length; i += 1) {
    if (paragraphs[i].index !== i + 1) return fail(`paragraphs: пропущен или дублируется index ${i + 1}`);
  }

  // --- claims: закрытый enum type + дословная цитата ---
  const rawClaims = asArray(raw.claims);
  if (!rawClaims) return fail("claims должен быть массивом");
  const claims: ClaimRecord[] = [];
  for (const item of rawClaims) {
    if (!isRecord(item)) return fail("claims[]: запись не объект");
    const id = asString(item.id);
    const type = asString(item.type);
    const text = asString(item.text);
    const quote = asString(item.quote);
    if (!id || !type || !text || !quote) return fail("claims[]: нужны id/type/text/quote строками");
    if (!CLAIM_SET.has(type)) return fail(`claims[].type вне словаря: ${type}`);
    // Id модели не доверяем (дырки/дубли): финальную нумерацию C1..Cn ставит шаг после валидации.
    void id; // id модели не используется: перенумерация кодом в шаге
    if (!inRange(item.paragraphIndex, paragraphCount)) return fail("claims[].paragraphIndex вне диапазона");
    const resolved = resolveAt(quote, item.paragraphIndex);
    if (!resolved) { droppedQuotes += 1; continue; }
    claims.push({ id, type: type as ClaimRecord["type"], text, quote: resolved.quote, paragraphIndex: resolved.paragraphIndex });
  }
  if (claims.length === 0) return fail("claims пуст после отброса битых цитат");

  // --- numbers ---
  const rawNumbers = asArray(raw.numbers);
  if (!rawNumbers) return fail("numbers должен быть массивом");
  const numbers: NumberRecord[] = [];
  for (const item of rawNumbers) {
    if (!isRecord(item)) return fail("numbers[]: запись не объект");
    const kind = asString(item.kind);
    const value = asString(item.value);
    const quote = asString(item.quote);
    if (!kind || !value || !quote) return fail("numbers[]: нужны kind/value/quote строками");
    if (!NUMBER_SET.has(kind)) return fail(`numbers[].kind вне словаря: ${kind}`);
    if (!inRange(item.paragraphIndex, paragraphCount)) return fail("numbers[].paragraphIndex вне диапазона");
    const resolved = resolveAt(quote, item.paragraphIndex);
    if (!resolved) { droppedQuotes += 1; continue; }
    // Значение обязано буквально встречаться внутри (привязанной) цитаты.
    if (!resolved.quote.includes(value)) { droppedQuotes += 1; continue; }
    numbers.push({ kind: kind as NumberRecord["kind"], value, quote: resolved.quote, paragraphIndex: resolved.paragraphIndex });
  }

  // --- timeline: marker=1 quote, sequence/cause=2 ---
  const rawTimeline = asArray(raw.timeline);
  if (!rawTimeline) return fail("timeline должен быть массивом");
  const timeline: TimelineRecord[] = [];
  for (const item of rawTimeline) {
    if (!isRecord(item)) return fail("timeline[]: запись не объект");
    const kind = asString(item.kind);
    if (!kind || !TIMELINE_SET.has(kind)) return fail(`timeline[].kind вне словаря: ${kind ?? "?"}`);
    const quotes = asArray(item.quotes)?.filter((q): q is string => typeof q === "string") ?? [];
    const need = kind === "marker" ? 1 : 2;
    if (quotes.length < need) return fail(`timeline[${kind}]: нужно минимум ${need} цитат(ы)`);
    if (!inRange(item.paragraphIndex, paragraphCount)) return fail("timeline[].paragraphIndex вне диапазона");
    const pIdx = item.paragraphIndex;
    const resolvedItems = quotes.map((q) => resolveAt(q, pIdx));
    if (resolvedItems.some((r) => r === null)) { droppedQuotes += 1; continue; }
    const bound = resolvedItems as Array<{ quote: string; paragraphIndex: number }>;
    const boundQuotes = bound.map((b) => b.quote);
    // Cause без явной причинной связки в тексте — додуманная причинность: отбрасываем запись.
    if (kind === "cause" && !hasCauseConnector(boundQuotes)) { droppedQuotes += 1; continue; }
    timeline.push({ kind: kind as TimelineRecord["kind"], quotes: boundQuotes.slice(0, need), paragraphIndex: bound[0].paragraphIndex });
  }

  // --- repetitions: все вхождения, индексы в том же порядке ---
  const rawRepetitions = asArray(raw.repetitions);
  if (!rawRepetitions) return fail("repetitions должен быть массивом");
  const repetitions: RepetitionRecord[] = [];
  for (const item of rawRepetitions) {
    if (!isRecord(item)) return fail("repetitions[]: запись не объект");
    const kind = asString(item.kind);
    if (!kind || !REPETITION_SET.has(kind)) return fail(`repetitions[].kind вне словаря: ${kind ?? "?"}`);
    const quotes = asArray(item.quotes)?.filter((q): q is string => typeof q === "string") ?? [];
    const indexes = asArray(item.paragraphIndexes)?.filter((n): n is number => typeof n === "number") ?? [];
    if (quotes.length === 0 || indexes.length !== quotes.length) return fail("repetitions[]: quotes и paragraphIndexes разной длины");
    if (!indexes.every((n) => inRange(n, paragraphCount))) return fail("repetitions[].paragraphIndexes вне диапазона");
    const resolvedItems = quotes.map((q, k) => resolveAt(q, indexes[k]));
    if (resolvedItems.some((r) => r === null)) { droppedQuotes += 1; continue; }
    const bound = resolvedItems as Array<{ quote: string; paragraphIndex: number }>;
    repetitions.push({
      kind: kind as RepetitionRecord["kind"],
      quotes: bound.map((b) => b.quote),
      paragraphIndexes: bound.map((b) => b.paragraphIndex),
    });
  }

  // --- transitions ---
  const rawTransitions = isRecord(raw.transitions) ? raw.transitions : {};
  const openings = (asArray(rawTransitions.openings) ?? []).flatMap((q) => {
    if (typeof q !== "string") return [];
    const r = resolveQ(q);
    return r ? [r] : [];
  });
  const finale = (asArray(rawTransitions.finale) ?? []).flatMap((q) => {
    if (typeof q !== "string") return [];
    const r = resolveQ(q);
    return r ? [r] : [];
  });
  const transitions: TransitionsBlock = { openings, finale };

  // --- voiceObservations: свободный тег, дословная цитата ---
  const rawVoice = asArray(raw.voiceObservations);
  if (!rawVoice) return fail("voiceObservations должен быть массивом");
  const voiceObservations: VoiceObservation[] = [];
  for (const item of rawVoice) {
    if (!isRecord(item)) return fail("voiceObservations[]: запись не объект");
    const tag = asString(item.tag);
    const quote = asString(item.quote);
    if (!tag || !quote) return fail("voiceObservations[]: нужны tag/quote строками");
    if (!inRange(item.paragraphIndex, paragraphCount)) return fail("voiceObservations[].paragraphIndex вне диапазона");
    const resolved = resolveAt(quote, item.paragraphIndex);
    if (!resolved) { droppedQuotes += 1; continue; }
    voiceObservations.push({ tag, quote: resolved.quote, paragraphIndex: resolved.paragraphIndex });
  }

  // --- suspicious ---
  const rawSuspicious = asArray(raw.suspicious);
  if (!rawSuspicious) return fail("suspicious должен быть массивом");
  const suspicious: SuspiciousRecord[] = [];
  for (const item of rawSuspicious) {
    if (!isRecord(item)) return fail("suspicious[]: запись не объект");
    const quote = asString(item.quote);
    const reason = asString(item.reason);
    if (!quote || !reason) return fail("suspicious[]: нужны quote/reason строками");
    if (!inRange(item.paragraphIndex, paragraphCount)) return fail("suspicious[].paragraphIndex вне диапазона");
    const resolved = resolveAt(quote, item.paragraphIndex);
    if (!resolved) { droppedQuotes += 1; continue; }
    suspicious.push({ quote: resolved.quote, paragraphIndex: resolved.paragraphIndex, reason });
  }

  // --- title: только когда заголовок передан на вход ---
  let title: TitleBlock | undefined;
  if (hasTitle && isRecord(raw.title)) {
    const quote = asString(raw.title.quote);
    const observations = (asArray(raw.title.observations) ?? []).filter((o): o is string => typeof o === "string");
    if (quote) title = { quote: resolveQ(quote) ?? quote, observations };
  }

  return {
    ok: true,
    droppedQuotes,
    value: {
      summary,
      paragraphs,
      claims,
      numbers,
      timeline,
      repetitions,
      transitions,
      voiceObservations,
      suspicious,
      ...(title ? { title } : {}),
    },
  };
}
