// Типы единого системного справочника кодов ошибок шагов (PipelineRun и ValidationRun).
// Чистый shared-модуль без зависимостей от Prisma и доменных фич.

export type ErrorGroup = "provider" | "timeout" | "model" | "parser_guard" | "db" | "other";

export type ErrorTone = "danger" | "warning" | "neutral";

export type ErrorCode =
  // provider
  | "provider_rate_limit"
  | "provider_http_5xx"
  | "network_error"
  // timeout
  | "timeout_ttft"
  | "timeout_idle"
  | "timeout_step"
  | "timeout_zombie"
  // model
  | "reasoning_loop"
  | "content_loop"
  | "output_truncated"
  | "empty_response"
  // parser_guard
  | "parse_schema_error"
  | "guard_rejected"
  | "synthesizer_degraded"
  // db
  | "db_transient"
  | "db_error"
  // other
  | "unknown";

export interface ErrorCatalogItem {
  code: ErrorCode;
  group: ErrorGroup;
  label: string;
  description: string;
  tone: ErrorTone;
}
