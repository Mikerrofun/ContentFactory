// Guard cleaner (G2): проверка потерь длины и уникальных числовых токенов.
// Считаем УНИКАЛЬНЫЕ числовые токены исходника (нормализуя горизонтальные пробелы-разделители тысяч):
// потеряно > 12% различных чисел → fail. Повтор одного и того же числа в нескольких
// блоках разрешён (дубли одной цифры срезаются свободно — токен остаётся в тексте).
// Дополнительно: заголовок блока роли (## …[ID]) не должен остаться без тела —
// «пустышка» хуже отсутствия блока (модель видит маркер донора и пустоту).
import { ANCHOR_MARKERS, BLOCK_HEADER_ID_REGEX } from "@/shared/config/prompt-format.config";
import { numberTokens } from "@/shared/lib/number-tokens";
import {
  CLEANER_MAX_DIGIT_DROP,
  CLEANER_MAX_LEN_DROP,
  CLEANER_MAX_REJECT_RATIO,
} from "../../config/generation.config";
import type { GuardResult } from "./types";

function extractAnchorSpan(text: string): string | null {
  const start = text.indexOf(ANCHOR_MARKERS.start);
  if (start < 0) return null;
  const end = text.indexOf(ANCHOR_MARKERS.end, start + ANCHOR_MARKERS.start.length);
  if (end < 0) return null;
  return text.slice(start, end + ANCHOR_MARKERS.end.length);
}

const pct = (x: number): string => `${Math.round(x * 100)}%`;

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

// Содержательные инварианты бандла (без проверки доли rejected):
// якорь байт-в-байт, длина <= 30% потери, уникальные числа <= 12% потери, без пустых [ID]-заголовков.
export function checkInvariants(original: string, cleaned: string): GuardResult {
  // Страховка на случай прямого вызова с текстом, содержащим маркеры якоря:
  // якорь и его маркеры должны остаться байт-в-байт исходными.
  const origAnchor = extractAnchorSpan(original);
  if (origAnchor !== null && extractAnchorSpan(cleaned) !== origAnchor) {
    return { ok: false, reason: "якорь изменён или повреждён — редактировать якорь запрещено" };
  }

  const origLen = original.length;
  if (origLen > 0) {
    const lenDrop = (origLen - cleaned.length) / origLen;
    if (lenDrop > CLEANER_MAX_LEN_DROP) {
      return { ok: false, reason: `слишком сильная обрезка: потеряно ${pct(lenDrop)} длины` };
    }
  }

  // Инвариант уникальных чисел: различные числовые токены не должны исчезать пачкой
  // (дубли одного и того же числа в разных блоках можно срезать свободно).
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

export function checkGuard(original: string, cleaned: string, rejected: number, total: number): GuardResult {
  // Страховка якоря проверяется первой, чтобы повреждение якоря всегда имело приоритет в ошибке.
  const origAnchor = extractAnchorSpan(original);
  if (origAnchor !== null && extractAnchorSpan(cleaned) !== origAnchor) {
    return { ok: false, reason: "якорь изменён или повреждён — редактировать якорь запрещено" };
  }

  // Если модель вернула непустые блоки, но НИ ОДИН не совпал с текстом бандла — попытка провалена.
  if (total > 0 && rejected === total) {
    return { ok: false, reason: "ни один SEARCH-блок не совпал с текстом бандла" };
  }

  // Если отклонено >= 30% SEARCH-блоков (при любом total > 0) — попытка провалена, нужен ретрай.
  if (total > 0) {
    const rejectRatio = rejected / total;
    if (rejectRatio >= CLEANER_MAX_REJECT_RATIO) {
      return {
        ok: false,
        reason: `отклонено ${rejected} из ${total} SEARCH-блоков (${pct(rejectRatio)}) — порог ${pct(CLEANER_MAX_REJECT_RATIO)}`,
      };
    }
  }

  return checkInvariants(original, cleaned);
}
