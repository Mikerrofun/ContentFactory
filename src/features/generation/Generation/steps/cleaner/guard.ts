// Guard cleaner (G2): проверка потерь длины/цифр.
// v2: помимо долей длины/цифр-символов — ИНВАРИАНТ уникальных фактов.
// Проверка по символам-цифрам пропускала вырезание целых блоков: «100 000» — всего
// 6 цифр-символов из сотен в бандле (2–3%), а факт потерян полностью. Поэтому считаем
// УНИКАЛЬНЫЕ числовые токены исходника (нормализуя пробелы-разделители тысяч):
// потеряно > 12% различных чисел → fail. Повтор одного и того же числа в нескольких
// блоках разрешён (дубли одной цифры срезаются свободно — токен остаётся в тексте).
// Дополнительно: заголовок блока роли (## …[ID]) не должен остаться без тела —
// «пустышка» хуже отсутствия блока (модель видит маркер донора и пустоту).
import { ANCHOR_MARKERS, BLOCK_HEADER_ID_REGEX } from "@/shared/config/prompt-format.config";
import { CLEANER_MAX_DIGIT_DROP, CLEANER_MAX_LEN_DROP } from "../../config/generation.config";
import type { GuardResult } from "./types";

function extractAnchorSpan(text: string): string | null {
  const start = text.indexOf(ANCHOR_MARKERS.start);
  if (start < 0) return null;
  const end = text.indexOf(ANCHOR_MARKERS.end, start + ANCHOR_MARKERS.start.length);
  if (end < 0) return null;
  return text.slice(start, end + ANCHOR_MARKERS.end.length);
}

// Вырезаем URL/ссылки и [ID]-теги блоков перед подсчётом цифр и числовых токенов,
// чтобы удаление рекламных ссылок (vk.com/wall60384901_6425) не провоцировало ложный провал guard.
function stripNoisyDigitSources(s: string): string {
  return s
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\b(?:vk\.com|t\.me|telegram\.me|youtu\.be|youtube\.com|clck\.ru)\/\S+/gi, " ")
    .replace(/\b[a-z0-9а-яё-]+(?:\.[a-z0-9а-яё-]+)*\.[a-zа-яё]{2,}\/\S+/gi, " ")
    .replace(/\[[A-Z]+[-_]\d+\]/g, " ");
}

const digits = (s: string): number => (stripNoisyDigitSources(s).match(/\d/g) ?? []).length;
const pct = (x: number): string => `${Math.round(x * 100)}%`;

// Числовые токены: «200 000», «1 640 453», «5-7», «2,5» — нормализуем разделители.
function numberTokens(s: string): Set<string> {
  const out = new Set<string>();
  for (const m of stripNoisyDigitSources(s).matchAll(/\d[\d\s.,]*\d|\d/g)) {
    const tok = m[0].replace(/[\s\u00A0]/g, "").replace(/,$/, "").replace(/^\./, "");
    if (/^\d{1,3}([.,]\d+)*$/.test(tok) || /^\d+$/.test(tok)) out.add(tok);
  }
  return out;
}

function blockHeadersWithBody(text: string): string[] {
  const headers: Array<{ header: string; start: number }> = [];
  for (const m of text.matchAll(BLOCK_HEADER_ID_REGEX)) {
    headers.push({ header: m[0].trim(), start: m.index ?? 0 });
  }
  const noBody: string[] = [];
  for (let i = 0; i < headers.length; i += 1) {
    const h = headers[i];
    const nextStart = i + 1 < headers.length ? headers[i + 1].start : text.length;
    const body = text.slice(h.start + h.header.length, nextStart).trim();
    if (!body) noBody.push(h.header);
  }
  return noBody;
}

export function checkGuard(original: string, cleaned: string, rejected: number, total: number): GuardResult {
  // Страховка на случай прямого вызова с текстом, содержащим маркеры якоря:
  // якорь и его маркеры должны остаться байт-в-байт исходными.
  const origAnchor = extractAnchorSpan(original);
  if (origAnchor !== null && extractAnchorSpan(cleaned) !== origAnchor) {
    return { ok: false, reason: "якорь изменён или повреждён — редактировать якорь запрещено" };
  }

  // Нет применённых правок (все блоки отклонены) и длина не изменилась → это «нет правок».
  if (total > 0 && rejected === total && cleaned.length === original.length) {
    return { ok: true };
  }

  const origLen = original.length;
  if (origLen > 0) {
    const lenDrop = (origLen - cleaned.length) / origLen;
    if (lenDrop > CLEANER_MAX_LEN_DROP) {
      return { ok: false, reason: `слишком сильная обрезка: потеряно ${pct(lenDrop)} длины` };
    }
  }

  const origDigits = digits(original);
  if (origDigits > 0) {
    const digDrop = (origDigits - digits(cleaned)) / origDigits;
    if (digDrop > CLEANER_MAX_DIGIT_DROP) {
      return { ok: false, reason: `потеряно ${pct(digDrop)} цифр/фактов` };
    }
  }

  // Инвариант уникальных чисел: различные числовые токены не должны исчезать пачкой.
  const origNums = numberTokens(original);
  if (origNums.size > 0) {
    const cleanedNums = numberTokens(cleaned);
    let lostNums = 0;
    for (const t of origNums) if (!cleanedNums.has(t)) lostNums += 1;
    const numDrop = lostNums / origNums.size;
    if (numDrop > CLEANER_MAX_DIGIT_DROP) {
      return {
        ok: false,
        reason: `потеряно уникальных чисел: ${lostNums} из ${origNums.size} (${pct(numDrop)}) — блоки с уникальной фактурой вырезаны целиком`,
      };
    }
  }

  // Заголовок блока роли без тела — попытка невалидна (пустышка вместо блока).
  const emptyHeaders = blockHeadersWithBody(cleaned);
  const origHeaders = new Set(blockHeadersWithBody(original));
  const newlyEmpty = emptyHeaders.filter((h) => !origHeaders.has(h));
  if (newlyEmpty.length > 0) {
    return {
      ok: false,
      reason: `очистка оставила заголовок блока без тела: ${newlyEmpty.join("; ")} — блок либо сохраняй целиком, либо вырезай вместе с заголовком`,
    };
  }

  return { ok: true };
}
