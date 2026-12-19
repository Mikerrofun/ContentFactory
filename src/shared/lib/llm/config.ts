// Общие дефолты OpenRouter SSE-транспорта и перебора провайдеров.
export const DEFAULT_MAX_TOKENS = 7000;

// Таймауты SSE-стрима OpenRouter (мс): TTFT — ожидание первого реального токена,
// Idle — максимальная тишина между реальными токенами.
export const DEFAULT_STREAM_TTFT_MS = 45_000;
export const DEFAULT_STREAM_IDLE_MS = 30_000;

// Максимум попыток на одну модель при переборе провайдеров:
// один проход по паре провайдеров (A → B) без повторного захода на упавший.
export const MODEL_PROVIDER_MAX_ATTEMPTS = 2;

// Потолки max_completion_tokens отдельных провайдеров OpenRouter:
// клампим maxTokens перед отправкой, чтобы запасной провайдер не отдавал HTTP 400
// при большом лимите (например, DRAFTS_MAX_TOKENS = 164_000).
export const PROVIDER_MAX_TOKENS_CAP: Record<string, number> = {
  "modelrun/fp4": 131_072,
  "pareto-inference/nvfp4": 131_072,
};

// Консервативные параметры детектора точного зацикливания в фазе reasoning (только точный периодический суффикс).
export const REASONING_LOOP_WINDOW_CHARS = 6_000;
export const REASONING_LOOP_WARMUP_CHARS = 1_500;
export const REASONING_LOOP_CHECK_INTERVAL_CHARS = 250;
export const REASONING_LOOP_MIN_PERIOD = 30;
export const REASONING_LOOP_MAX_PERIOD = 1_200;
export const REASONING_LOOP_SHORT_PERIOD_THRESHOLD = 120;
export const REASONING_LOOP_MIN_REPEATS_SHORT = 5;
export const REASONING_LOOP_MIN_REPEATS_LONG = 4;

// Более мягкие (консервативные) параметры детектора точного зацикливания в фазе content:
// перехватывает буквальный посимвольный цикл в длинном JSON без ложных срабатываний на похожих записях.
export const CONTENT_LOOP_WINDOW_CHARS = 8_000;
export const CONTENT_LOOP_WARMUP_CHARS = 3_000;
export const CONTENT_LOOP_CHECK_INTERVAL_CHARS = 500;
export const CONTENT_LOOP_MIN_PERIOD = 40;
export const CONTENT_LOOP_MAX_PERIOD = 1_200;
export const CONTENT_LOOP_SHORT_PERIOD_THRESHOLD = 120;
export const CONTENT_LOOP_MIN_REPEATS_SHORT = 8;
export const CONTENT_LOOP_MIN_REPEATS_LONG = 6;
