// Детектор точного периодического зацикливания в SSE-потоке (переиспользуется для reasoning и content).
// Использует Z-функцию на развёрнутом скользящем хвосте за O(W): ищет блок длиной
// minPeriod..maxPeriod символов, повторяющийся строго подряд в самом конце хвоста.
import {
  REASONING_LOOP_CHECK_INTERVAL_CHARS,
  REASONING_LOOP_MAX_PERIOD,
  REASONING_LOOP_MIN_PERIOD,
  REASONING_LOOP_MIN_REPEATS_LONG,
  REASONING_LOOP_MIN_REPEATS_SHORT,
  REASONING_LOOP_SHORT_PERIOD_THRESHOLD,
  REASONING_LOOP_WARMUP_CHARS,
  REASONING_LOOP_WINDOW_CHARS,
} from "./config";

export interface ReasoningLoopMatch {
  period: number;
  repeats: number;
  sample: string;
}

export interface ReasoningLoopDetectorOptions {
  windowChars?: number;
  warmupChars?: number;
  checkIntervalChars?: number;
  minPeriod?: number;
  maxPeriod?: number;
  shortPeriodThreshold?: number;
  minRepeatsShort?: number;
  minRepeatsLong?: number;
}

// Ошибка зацикливания потока (reasoning или content): намеренно НЕ RetryableError, чтобы withRetry
// не повторял запрос на том же провайдере, а chatWithFallback пропустил зациклившегося провайдера.
export class ReasoningLoopError extends Error {
  readonly period: number;
  readonly repeats: number;
  readonly reasoningChars: number;
  readonly sample: string;
  readonly phase: "reasoning" | "content";

  constructor(
    message: string,
    info: {
      period: number;
      repeats: number;
      reasoningChars: number;
      sample: string;
      phase?: "reasoning" | "content";
    },
  ) {
    super(message);
    this.name = "ReasoningLoopError";
    this.period = info.period;
    this.repeats = info.repeats;
    this.reasoningChars = info.reasoningChars;
    this.sample = info.sample;
    this.phase = info.phase ?? "reasoning";
  }
}

function buildSample(tail: string, period: number): string {
  const raw = tail.slice(tail.length - period);
  const compact = raw.replace(/\s+/g, " ").trim();
  return compact.length > 80 ? `${compact.slice(0, 80)}…` : compact;
}

// Чистая проверка точного периодического суффикса на хвосте строки за O(N).
// Для развёрнутой строки rev[k] = tail[n - 1 - k] блок длины p повторяется r раз
// строго подряд в самом конце tail тогда и только тогда, когда Z[p] >= (r - 1) * p.
export function detectExactSuffixLoop(
  tail: string,
  opts: {
    minPeriod?: number;
    maxPeriod?: number;
    shortPeriodThreshold?: number;
    minRepeatsShort?: number;
    minRepeatsLong?: number;
  } = {},
): ReasoningLoopMatch | null {
  const minPeriod = opts.minPeriod ?? REASONING_LOOP_MIN_PERIOD;
  const maxPeriod = opts.maxPeriod ?? REASONING_LOOP_MAX_PERIOD;
  const shortThreshold = opts.shortPeriodThreshold ?? REASONING_LOOP_SHORT_PERIOD_THRESHOLD;
  const minRepeatsShort = opts.minRepeatsShort ?? REASONING_LOOP_MIN_REPEATS_SHORT;
  const minRepeatsLong = opts.minRepeatsLong ?? REASONING_LOOP_MIN_REPEATS_LONG;

  const n = tail.length;
  const minNeeded = Math.min(minPeriod * minRepeatsShort, shortThreshold * minRepeatsLong);
  if (n < minNeeded) return null;

  // Разворачиваем хвост по code units (достаточно для точного побайтового/посимвольного цикла).
  const rev = new Uint16Array(n);
  for (let i = 0; i < n; i += 1) {
    rev[i] = tail.charCodeAt(n - 1 - i);
  }

  const z = new Int32Array(n);
  let left = 0;
  let right = 0;
  const limitP = Math.min(maxPeriod, Math.floor(n / Math.min(minRepeatsShort, minRepeatsLong)));

  for (let i = 1; i <= limitP; i += 1) {
    let zi = i <= right ? Math.min(right - i + 1, z[i - left]) : 0;
    while (i + zi < n && rev[zi] === rev[i + zi]) {
      zi += 1;
    }
    z[i] = zi;
    if (i + zi - 1 > right) {
      left = i;
      right = i + zi - 1;
    }

    if (i >= minPeriod && i <= limitP) {
      const requiredRepeats = i < shortThreshold ? minRepeatsShort : minRepeatsLong;
      if (zi >= (requiredRepeats - 1) * i) {
        const repeats = Math.floor(zi / i) + 1;
        return {
          period: i,
          repeats,
          sample: buildSample(tail, i),
        };
      }
    }
  }

  return null;
}

export class ReasoningLoopDetector {
  private readonly windowChars: number;
  private readonly warmupChars: number;
  private readonly checkIntervalChars: number;
  private readonly minPeriod: number;
  private readonly maxPeriod: number;
  private readonly shortPeriodThreshold: number;
  private readonly minRepeatsShort: number;
  private readonly minRepeatsLong: number;

  private buffer = "";
  private totalChars = 0;
  private sinceLastCheck = 0;
  private active = true;

  constructor(opts: ReasoningLoopDetectorOptions = {}) {
    this.windowChars = opts.windowChars ?? REASONING_LOOP_WINDOW_CHARS;
    this.warmupChars = opts.warmupChars ?? REASONING_LOOP_WARMUP_CHARS;
    this.checkIntervalChars = opts.checkIntervalChars ?? REASONING_LOOP_CHECK_INTERVAL_CHARS;
    this.minPeriod = opts.minPeriod ?? REASONING_LOOP_MIN_PERIOD;
    this.maxPeriod = opts.maxPeriod ?? REASONING_LOOP_MAX_PERIOD;
    this.shortPeriodThreshold = opts.shortPeriodThreshold ?? REASONING_LOOP_SHORT_PERIOD_THRESHOLD;
    this.minRepeatsShort = opts.minRepeatsShort ?? REASONING_LOOP_MIN_REPEATS_SHORT;
    this.minRepeatsLong = opts.minRepeatsLong ?? REASONING_LOOP_MIN_REPEATS_LONG;
  }

  get reasoningChars(): number {
    return this.totalChars;
  }

  // Отключаем детектор и освобождаем буфер, как только модель перешла к финальному content.
  disable(): void {
    this.active = false;
    this.buffer = "";
  }

  push(chunk: string): ReasoningLoopMatch | null {
    if (!this.active || !chunk) return null;

    this.totalChars += chunk.length;
    this.sinceLastCheck += chunk.length;
    this.buffer += chunk;

    if (this.buffer.length > this.windowChars) {
      this.buffer = this.buffer.slice(-this.windowChars);
    }

    if (this.totalChars < this.warmupChars) return null;
    if (this.sinceLastCheck < this.checkIntervalChars) return null;

    this.sinceLastCheck = 0;
    return detectExactSuffixLoop(this.buffer, {
      minPeriod: this.minPeriod,
      maxPeriod: this.maxPeriod,
      shortPeriodThreshold: this.shortPeriodThreshold,
      minRepeatsShort: this.minRepeatsShort,
      minRepeatsLong: this.minRepeatsLong,
    });
  }
}
