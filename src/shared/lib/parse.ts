// Pure-парсеры значений из БД (Json-колонки/векторы) и текста в токены.
// Вынесено из retrieval-шагов (profile/recall/spices/dedup/mmr) — тела без изменений.

export function strArray(value: unknown): string[] | null {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : null;
}

export function numArray(value: unknown): number[] | null {
  return Array.isArray(value) ? value.filter((v): v is number => typeof v === "number") : null;
}

export function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

// factEmbeddings — Json (массив векторов) или строка. Приводим к number[][] | null.
export function parseFactEmbeddings(value: unknown): number[][] | null {
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(raw)) return null;
  const out: number[][] = [];
  for (const v of raw) {
    if (Array.isArray(v)) out.push(v.filter((x): x is number => typeof x === "number"));
  }
  return out.length > 0 ? out : null;
}

export function parseVector(text: string | null): number[] | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    return Array.isArray(parsed) ? (parsed as number[]) : null;
  } catch {
    return null;
  }
}

// Токены текста (unicode-буквы/цифры, lower).
export function tokens(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
}
