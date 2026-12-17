// Общие дефолты OpenRouter SSE-транспорта и перебора провайдеров.
export const DEFAULT_MAX_TOKENS = 7000;

// Таймауты SSE-стрима OpenRouter (мс): TTFT — ожидание первого реального токена,
// Idle — максимальная тишина между реальными токенами.
export const DEFAULT_STREAM_TTFT_MS = 45_000;
export const DEFAULT_STREAM_IDLE_MS = 30_000;

// Максимум попыток на одну модель при round-robin переборе нескольких провайдеров.
export const MODEL_PROVIDER_MAX_ATTEMPTS = 3;
