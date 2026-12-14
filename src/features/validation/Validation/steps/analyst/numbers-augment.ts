// Кодовый добор чисел паспорта (v3): модель стабильно теряет длительности словами
// («пять лет», «восемь месяцев») и суммы. Добор — только высокодостоверные паттерны
// с цитатой-предложением; имена/события не трогаем. Дубли по нормализованному ядру
// значения и paragraphIndex не добавляются («600 000» == «600 000 рублей»).
import { splitParagraphs } from "./metrics";
import type { NumberRecord } from "./types";

const WORD_NUMBERS = [
  "один", "одна", "одно", "два", "две", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять", "десять",
  "одиннадцать", "двенадцать", "тринадцать", "четырнадцать", "пятнадцать", "шестнадцать", "семнадцать", "восемнадцать", "девятнадцать",
  "двадцать", "тридцать", "сорок", "пятьдесят", "шестьдесят", "семьдесят", "восемьдесят", "девяносто", "сто",
];
const DURATION_WORDS = [
  "год", "года", "лет", "месяц", "месяца", "месяцев", "неделя", "недели", "недель", "день", "дня", "дней",
  "час", "часа", "часов", "минут", "минуты", "полгода",
];
// Без lookbehind: границы по соседним символам проверяются в цикле.
const NUM_WORD_RE = new RegExp("(" + WORD_NUMBERS.join("|") + ")\\s+(" + DURATION_WORDS.join("|") + ")", "gi");
const DIGIT_RE = /(\d[ \d]*\d?(?:\.\d+)?\s*(?:(?:в\s+)?(?:%|процентов|лет|года|год|месяцев|месяца|месяц|недель|недели|неделя|дней|дня|день|часов|часа|час|минут[уы]?|тыс\.?|млн\.?|млрд\.?|руб(?:\.|лей)?|\u20BD|долларов|евро)))/gi;
const RANGE_RE = /(\d[ \d]*\d?\s*[-\u2013\u2014]\s*\d[ \d]*\d?(?:\s*(?:тыс\.?|млн\.?|млрд\.?|%|руб(?:\.|лей)?|\u20BD))?)/g;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[а-яёa-z0-9]/i.test(ch);
}

function sentenceOf(flatParagraph: string, matchIndex: number): string {
  let start = 0;
  for (let i = 0; i < matchIndex && i < flatParagraph.length; i += 1) {
    if (/[.!?…]/.test(flatParagraph[i]) && flatParagraph[i + 1] === " ") start = i + 2;
  }
  let end = flatParagraph.length;
  for (let i = matchIndex; i < flatParagraph.length; i += 1) {
    if (/[.!?…]/.test(flatParagraph[i])) { end = i + 1; break; }
  }
  const sent = flatParagraph.slice(start, end).trim();
  return sent.length >= 12 ? sent : flatParagraph.trim();
}

// Нормализованное числовое ядро значения для дедупа: «600 000» и «600 000 рублей» — один дубль.
// Единицы (руб, тыс., млн., ₽, лет, месяцев) в ключ не входят; дедуп идёт внутри абзаца,
// поэтому «5 лет» и «5 месяцев» в разных абзацах не слипаются, а внутри одного абзаца
// повторы одного числа — шум, который добор и режет.
function numberCoreKey(raw: string): string {
  const s = raw
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:больше чем|больше|более|около|примерно|~|>|≥)\s*/, "")
    .replace(/[‐-―−]/g, "-")
    .replace(/\s*-\s*/g, "-")
    .replace(/[.,]\s*$/, "");
  const digits = (t: string) => t.replace(/[\s.]/g, "");
  const range = s.match(/^(\d[\d\s.]*\d|\d)-(\d[\d\s.]*\d|\d)/);
  if (range) return `${digits(range[1])}-${digits(range[2])}`;
  const single = s.match(/^(\d[\d\s.]*\d|\d)(?:[.,](\d+))?/);
  if (single) return digits(single[1]) + (single[2] ? `.${single[2]}` : "");
  return (s.match(/^[а-яё]+(?:\s+[а-яё]+)?/)?.[0] ?? s).trim();
}

export function augmentNumbers(sourceText: string, modelNumbers: NumberRecord[]): NumberRecord[] {
  const paragraphs = splitParagraphs(sourceText);
  const seen = new Set<string>();
  const out: NumberRecord[] = [];
  for (const n of modelNumbers) {
    const key = `${numberCoreKey(n.value)}|${n.paragraphIndex}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(n);
  }
  const push = (kind: NumberRecord["kind"], valueRaw: string, paragraphIndex: number, quote: string) => {
    const value = valueRaw.trim().replace(/\s+/g, " ");
    if (!value) return;
    const key = `${numberCoreKey(value)}|${paragraphIndex}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, value, quote, paragraphIndex });
  };
  paragraphs.forEach((paragraph, pi) => {
    const flat = paragraph.replace(/\s+/g, " ");
    for (const m of flat.matchAll(NUM_WORD_RE)) {
      const idx = m.index ?? 0;
      if (isWordChar(flat[idx - 1]) || isWordChar(flat[idx + m[0].length])) continue;
      push("deadline", m[0], pi, sentenceOf(flat, idx));
    }
    for (const m of flat.matchAll(DIGIT_RE)) {
      const idx = m.index ?? 0;
      if (isWordChar(flat[idx - 1]) || isWordChar(flat[idx + m[0].length])) continue;
      const v = m[1];
      const isDeadline = /лет|года|год|месяц|недел|дн|час|минут/.test(v.toLowerCase());
      push(isDeadline ? "deadline" : "number", v, pi, sentenceOf(flat, idx));
    }
    for (const m of flat.matchAll(RANGE_RE)) {
      const idx = m.index ?? 0;
      if (isWordChar(flat[idx - 1]) || isWordChar(flat[idx + m[0].length])) continue;
      push("number", m[1], pi, sentenceOf(flat, idx));
    }
  });
  return out;
}
