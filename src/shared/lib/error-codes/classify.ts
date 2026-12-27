// Детерминированный классификатор ошибок шагов → ErrorCode + форматирование сообщения.
// Переиспользует ReasoningLoopError и isTransientDbError без дублирования логики.
import { ReasoningLoopError } from "../llm/reasoning-loop";
import { isTransientDbError } from "../net/db-transient";
import type { ErrorCode } from "./types";

interface ClassificationRule {
  code: ErrorCode;
  patterns: readonly RegExp[];
}

// Упорядоченные правила: от наиболее специфичных к общим.
const CLASSIFICATION_RULES: readonly ClassificationRule[] = [
  {
    code: "timeout_zombie",
    patterns: [
      /перезапуском сервера/i,
      /таймаут или рестарт процесса/i,
      /zombie[- ]?guard/i,
    ],
  },
  {
    code: "timeout_ttft",
    patterns: [
      /\bTTFT\b/i,
      /first token timeout/i,
    ],
  },
  {
    code: "timeout_idle",
    patterns: [
      /\bIdle\b.*timeout/i,
      /stream\s+Idle/i,
      /Idle\s+таймаут/i,
    ],
  },
  {
    code: "timeout_step",
    patterns: [
      /превышен дедлайн шага/i,
      /превышен общий таймаут/i,
      /\bAbortError\b/i,
      /\bstep deadline\b/i,
    ],
  },
  {
    code: "reasoning_loop",
    patterns: [/reasoning\s+loop/i],
  },
  {
    code: "content_loop",
    patterns: [/content\s+loop/i],
  },
  {
    code: "synthesizer_degraded",
    patterns: [
      /synthesizer.*degraded/i,
      /degraded to code fallback/i,
      /кодовый fallback/i,
    ],
  },
  {
    code: "provider_rate_limit",
    patterns: [
      /(?:OpenRouter|Gemini|ClaudeHub|HTTP|status|error|code)[^0-9\n]{0,16}\b429\b/i,
      /\b429\b[^a-zа-яё0-9\n]{0,8}(?:too many requests|rate[- ]?limit|quota|error)/i,
      /rate[- ]?limit/i,
      /too many requests/i,
      /quota exceeded/i,
      /resource_exhausted/i,
    ],
  },
  {
    code: "provider_http_5xx",
    patterns: [
      /(?:OpenRouter|Gemini|ClaudeHub|HTTP|status|error|code)[^0-9\n]{0,16}\b(?:500|502|503|504|404)\b/i,
      /\b(?:500|502|503|504)\b[^a-zа-яё0-9\n]{0,8}(?:internal server error|bad gateway|service unavailable|gateway timeout|error)/i,
      /все модели .* недоступны/i,
      /нет доступных провайдеров/i,
      /основная модель .* недоступн/i,
      /модель .* недоступн/i,
    ],
  },
  {
    code: "output_truncated",
    patterns: [
      /finish_reason\s*=\s*length/i,
      /обрезан по лимиту токенов/i,
      /output truncated/i,
    ],
  },
  {
    code: "empty_response",
    patterns: [
      /пустой ответ/i,
      /ответ модели .* пуст/i,
      /empty response/i,
    ],
  },
  {
    code: "parse_schema_error",
    patterns: [
      /не является валидным JSON/i,
      /не содержит JSON/i,
      /не найден JSON/i,
      /не парсится/i,
      /невалидный JSON/i,
      /ответ не JSON/i,
      /ошибка схемы/i,
      /не прош[её]л схему/i,
      /невалидный паспорт/i,
      /невалидное заключение/i,
      /невалидный вердикт/i,
      /не удалось получить валидный (?:паспорт|вердикт|JSON)/i,
      /не удалось получить валидное заключение/i,
      /<regenerated_post>/i,
      /ошибка XML/i,
      /JSON\.parse/i,
      /Unexpected token .* JSON/i,
      /\bZodError\b/i,
    ],
  },
  {
    code: "guard_rejected",
    patterns: [
      /\bguard\b/i,
      /гвард/i,
      /Number-Lock/i,
      /dash[- ]?guard/i,
      /word[- ]?guard/i,
      /тонкий паспорт/i,
      /в реестре claims всего/i,
      /заголовок длиннее/i,
      /заголовок пустой/i,
      /не удалось получить валидный заголовок/i,
      /SEARCH-блок/i,
      /слишком сильная обрезка/i,
      /потеряно уникальных чисел/i,
      /якорь измен[её]н/i,
      /заголовок блока без тела/i,
      /\bNO_CHANGES\b/i,
      /технические префиксы абзацев/i,
      /markdown-фенсы/i,
      /чат-вводка/i,
      /текст не изменился/i,
      /длина текста отклонилась/i,
      /отклонено \d+ из \d+ правок/i,
      /cleaner откатился/i,
    ],
  },
  {
    code: "network_error",
    patterns: [
      /fetch failed/i,
      /\b(?:ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND|ECONNREFUSED|EAI_AGAIN)\b/,
      /connect(?:ion)?\s+timeout/i,
      /socket\s+timeout/i,
      /socket hang up/i,
      /network error/i,
      /отсутствует тело SSE-стрима/i,
      /OpenRouter error:/i,
      /stream error/i,
      /\bUND_ERR_/i,
    ],
  },
  {
    code: "db_transient",
    patterns: [
      /Connection terminated unexpectedly/i,
      /Client has encountered a connection error/i,
      /Server has closed the connection/i,
      /Can't reach database server/i,
      /database\s+timeout/i,
      /query\s+timeout/i,
      /\b(?:P1001|P1002|P1017|P2024|P2028|P2034|40001|40P01|08000|08003|08006|57P01)\b/,
    ],
  },
  {
    code: "db_error",
    patterns: [
      /PrismaClient/i,
      /\bP20\d\d\b/,
      /\bpostgres\b/i,
      /database error/i,
      /\bsqlstate\b/i,
    ],
  },
  // Широкий fallback по слову timeout стоит ниже network_error и db_transient,
  // чтобы не перехватывать connect timeout и database timeout.
  {
    code: "timeout_step",
    patterns: [/\btimeout\b/i],
  },
];

// Признаки сетевой ошибки LLM/HTTP, чтобы не спутать fetch-ошибку с ECONNRESET с db_transient.
const HTTP_FETCH_SIGNAL_RE = /fetch failed|OpenRouter|undici|SSE-стрима/i;

function extractRawMessage(errorOrMessage: unknown): string {
  if (typeof errorOrMessage === "string") return errorOrMessage;
  if (errorOrMessage instanceof Error) return errorOrMessage.message || errorOrMessage.name;
  if (errorOrMessage && typeof errorOrMessage === "object") {
    const rec = errorOrMessage as Record<string, unknown>;
    if (typeof rec.message === "string") return rec.message;
  }
  return errorOrMessage == null ? "" : String(errorOrMessage);
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return (error as { name?: unknown }).name === "AbortError";
}

function isPrismaOrPgObjectError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const rec = error as Record<string, unknown>;
  if (typeof rec.name === "string" && rec.name.startsWith("PrismaClient")) return true;
  if (typeof rec.code === "string" && /^P[12]\d{3}$/.test(rec.code)) return true;
  if (typeof rec.sqlState === "string" && rec.sqlState.length > 0) return true;
  return false;
}

export function classifyStepError(errorOrMessage: unknown): ErrorCode {
  if (errorOrMessage instanceof ReasoningLoopError) {
    return errorOrMessage.phase === "content" ? "content_loop" : "reasoning_loop";
  }

  if (isAbortError(errorOrMessage)) {
    return "timeout_step";
  }

  const message = extractRawMessage(errorOrMessage);

  // Для Error-объектов проверяем транзиентную БД-ошибку через shared db-retry,
  // но исключаем HTTP/LLM fetch-обрывы, чтобы ECONNRESET из fetch ушёл в network_error.
  if (
    errorOrMessage &&
    typeof errorOrMessage === "object" &&
    !HTTP_FETCH_SIGNAL_RE.test(message) &&
    isTransientDbError(errorOrMessage)
  ) {
    return "db_transient";
  }

  for (const rule of CLASSIFICATION_RULES) {
    if (rule.patterns.some((re) => re.test(message))) {
      return rule.code;
    }
  }

  if (isPrismaOrPgObjectError(errorOrMessage)) {
    return "db_error";
  }

  return "unknown";
}

export function formatErrorMessage(raw: unknown, maxLen = 300): string {
  const text = extractRawMessage(raw).replace(/\s+/g, " ").trim();
  if (!text) return "unknown error";
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(1, maxLen - 1))}…`;
}
