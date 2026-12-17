// Общие дефолты OpenRouter SSE-транспорта и перебора провайдеров.
export const DEFAULT_MAX_TOKENS = 7000;

// Таймауты SSE-стрима OpenRouter (мс): TTFT — ожидание первого реального токена,
// Idle — максимальная тишина между реальными токенами.
export const DEFAULT_STREAM_TTFT_MS = 45_000;
export const DEFAULT_STREAM_IDLE_MS = 30_000;

// Максимум попыток на одну модель при round-robin переборе нескольких провайдеров.
export const MODEL_PROVIDER_MAX_ATTEMPTS = 3;

// Консервативные параметры детектора точного зацикливания в фазе reasoning (только точный периодический суффикс).
export const REASONING_LOOP_WINDOW_CHARS = 6_000;
export const REASONING_LOOP_WARMUP_CHARS = 1_500;
export const REASONING_LOOP_CHECK_INTERVAL_CHARS = 250;
export const REASONING_LOOP_MIN_PERIOD = 30;
export const REASONING_LOOP_MAX_PERIOD = 1_200;
export const REASONING_LOOP_SHORT_PERIOD_THRESHOLD = 120;
export const REASONING_LOOP_MIN_REPEATS_SHORT = 5;
export const REASONING_LOOP_MIN_REPEATS_LONG = 4;
