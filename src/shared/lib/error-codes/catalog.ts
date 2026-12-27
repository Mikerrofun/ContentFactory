// Справочник-конфиг кодов ошибок: метаданные для классификации, роллапов и UI-отображения.
import type { ErrorCatalogItem, ErrorCode } from "./types";

export const ERROR_CATALOG: Readonly<Record<ErrorCode, ErrorCatalogItem>> = {
  // ── provider ──
  provider_rate_limit: {
    code: "provider_rate_limit",
    group: "provider",
    label: "Лимит провайдера (429)",
    description: "HTTP 429, превышение квоты или rate-limit провайдера LLM.",
    tone: "warning",
  },
  provider_http_5xx: {
    code: "provider_http_5xx",
    group: "provider",
    label: "Сбой провайдера (5xx / 404)",
    description: "HTTP 500/502/503/504, недоступная модель/провайдер (404) или исчерпание всех провайдеров.",
    tone: "danger",
  },
  network_error: {
    code: "network_error",
    group: "provider",
    label: "Сетевая ошибка",
    description: "Обрыв сокета, fetch failed, разрыв SSE-соединения или ошибка транспорта.",
    tone: "warning",
  },

  // ── timeout ──
  timeout_ttft: {
    code: "timeout_ttft",
    group: "timeout",
    label: "Таймаут первого токена (TTFT)",
    description: "Провайдер не прислал первый токен в течение таймаута TTFT (45s).",
    tone: "warning",
  },
  timeout_idle: {
    code: "timeout_idle",
    group: "timeout",
    label: "Зависание стрима (Idle)",
    description: "Стрим перестал отдавать токены дольше таймаута Idle (30s).",
    tone: "warning",
  },
  timeout_step: {
    code: "timeout_step",
    group: "timeout",
    label: "Таймаут шага / прогона",
    description: "Превышен дедлайн шага (withStepDeadline), общий таймаут прогона или AbortError.",
    tone: "danger",
  },
  timeout_zombie: {
    code: "timeout_zombie",
    group: "timeout",
    label: "Прерван / зомби-прогон",
    description: "Прогон закрыт через zombie-guard (рестарт процесса SIGTERM/SIGINT или stale sweep).",
    tone: "danger",
  },

  // ── model ──
  reasoning_loop: {
    code: "reasoning_loop",
    group: "model",
    label: "Зацикливание reasoning",
    description: "Детектор обнаружил периодический цикл в рассуждениях модели.",
    tone: "warning",
  },
  content_loop: {
    code: "content_loop",
    group: "model",
    label: "Зацикливание контента",
    description: "Детектор обнаружил периодический цикл в генерируемом тексте ответа.",
    tone: "warning",
  },
  output_truncated: {
    code: "output_truncated",
    group: "model",
    label: "Обрезка по max_tokens",
    description: "Ответ модели оборвался по лимиту токенов (finish_reason=length).",
    tone: "warning",
  },
  empty_response: {
    code: "empty_response",
    group: "model",
    label: "Пустой ответ модели",
    description: "Модель вернула пустой контент без полезного текста.",
    tone: "warning",
  },

  // ── parser_guard ──
  parse_schema_error: {
    code: "parse_schema_error",
    group: "parser_guard",
    label: "Ошибка парсинга / схемы",
    description: "Ответ не содержит валидный JSON/XML (<regenerated_post>) или не прошёл валидацию схемы.",
    tone: "warning",
  },
  guard_rejected: {
    code: "guard_rejected",
    group: "parser_guard",
    label: "Отклонено гвардом",
    description: "Ответ модели отклонён программным гвардом (cleaner, Number-Lock, dash/word-guard, длина заголовка, тонкий паспорт).",
    tone: "warning",
  },
  synthesizer_degraded: {
    code: "synthesizer_degraded",
    group: "parser_guard",
    label: "Деградация синтезатора",
    description: "Синтезатор валидации откатился на детерминированный кодовый fallback.",
    tone: "neutral",
  },

  // ── db ──
  db_transient: {
    code: "db_transient",
    group: "db",
    label: "Временный сбой БД",
    description: "Транзиентная ошибка соединения/пула/блокировки Postgres или Prisma.",
    tone: "warning",
  },
  db_error: {
    code: "db_error",
    group: "db",
    label: "Ошибка БД",
    description: "Нетранзиентная ошибка запроса, ограничений или схемы Prisma/Postgres.",
    tone: "danger",
  },

  // ── other ──
  unknown: {
    code: "unknown",
    group: "other",
    label: "Прочая ошибка",
    description: "Неклассифицированная ошибка или нарушение внутреннего инварианта.",
    tone: "neutral",
  },
};

export const ERROR_CODES: readonly ErrorCode[] = Object.keys(ERROR_CATALOG) as ErrorCode[];

const ERROR_CODE_SET = new Set<string>(ERROR_CODES);

export function isValidErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && ERROR_CODE_SET.has(value);
}

export function getErrorMeta(code: ErrorCode): ErrorCatalogItem {
  return ERROR_CATALOG[code];
}
