// Чистые утилиты нормализации кодов маркеров (M01..M22, C01..C08), дат UTC, процентов и перцентилей.
import { MARKER_C_REGEX, MARKER_M_REGEX } from "../config/statistics.config";

// Приводит кириллические/латинские маркеры к каноническому виду M01..M22 / C01..C08.
export function extractNormalizedIssueCodes(
  reason: string,
  fallbackChecker: string,
  fallbackSeverity: string,
): string[] {
  const codes = new Set<string>();

  MARKER_M_REGEX.lastIndex = 0;
  for (const match of reason.matchAll(MARKER_M_REGEX)) {
    const num = Number.parseInt(match[2], 10);
    if (num >= 1 && num <= 22) {
      codes.add(`M${String(num).padStart(2, "0")}`);
    }
  }

  MARKER_C_REGEX.lastIndex = 0;
  for (const match of reason.matchAll(MARKER_C_REGEX)) {
    const num = Number.parseInt(match[2], 10);
    if (num >= 1 && num <= 8) {
      codes.add(`C${String(num).padStart(2, "0")}`);
    }
  }

  if (codes.size > 0) return [...codes];
  const checker = fallbackChecker.trim() || "unknown";
  const severity = fallbackSeverity.trim() || "medium";
  return [`${checker}:${severity}`];
}

export function toUtcDateKey(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseUtcDateKey(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00.000Z`);
}

// Начало календарной недели (понедельник, UTC) для группировки трендов 90d/all.
export function toUtcWeekStartKey(dateKey: string): string {
  const d = parseUtcDateKey(dateKey);
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diffToMonday);
  return toUtcDateKey(d);
}

export function formatShortDateLabel(dateKey: string): string {
  const [, m, d] = dateKey.split("-");
  return `${d}.${m}`;
}

export function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function safePct(numerator: number, denominator: number, digits = 1): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return 0;
  const scale = 10 ** digits;
  return Math.round(((numerator / denominator) * 100) * scale) / scale;
}

export function safeDiv(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return null;
  return numerator / denominator;
}

export function roundNum(value: number, digits = 2): number {
  if (!Number.isFinite(value)) return 0;
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}
