// Guard cleaner (G2): проверка потерь длины/цифр.
// v2: помимо долей длины/цифр-символов — ИНВАРИАНТ уникальных фактов.
// Проверка по символам-цифрам пропускала вырезание целых блоков: «100 000» — всего
// 6 цифр-символов из сотен в бандле (2–3%), а факт потерян полностью. Поэтому считаем
// УНИКАЛЬНЫЕ числовые токены исходника (нормализуя пробелы-разделители тысяч):
// потеряно > 12% различных чисел → fail. Повтор одного и того же числа в нескольких
// блоках разрешён (дубли одной цифры срезаются свободно — токен остаётся в тексте).
// Дополнительно: заголовок блока роли (## …[ID]) не должен остаться без тела —
// «пустышка» хуже отсутствия блока (модель видит маркер донора и пустоту).
import { CLEANER_MAX_DIGIT_DROP, CLEANER_MAX_LEN_DROP } from "../../config/generation.config";
import type { GuardResult } from "./types";

const digits = (s: string): number => (s.match(/\d/g) ?? []).length;
const pct = (x: number): string => `${Math.round(x * 100)}%`;

// Числовые токены: «200 000», «1 640 453», «5-7», «2,5» — нормализуем разделители.
function numberTokens(s: string): Set<string> {
  const out = new Set<string>();
  for (const m of s.matchAll(/\d[\d\s.,]*\d|\d/g)) {
    const tok = m[0].replace(/[\s\u00A0]/g, "").replace(/,$/, "").replace(/^\./, "");
    if (/^\d{1,3}([.,]\d+)*$/.test(tok) || /^\d+$/.test(tok)) out.add(tok);
  }
  return out;
}

// Заголовки блоков ролей бандла: «## Фактура-донор [CASE_0008]» и т.п.
const BLOCK_HEADER = /^## .+$/gm;

function blockHeadersWithBody(text: string): string[] {
  const headers: Array<{ header: string; start: number }> = [];
  for (const m of text.matchAll(BLOCK_HEADER)) {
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
