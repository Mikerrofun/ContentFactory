// Контракты субагентов-чекеров валидации: находки, заключение и запись в ValidationRun.checks[].
// Чистые структуры — без БД/сети. Метрика прогона у чекера одна: score (решение владельца);
// блока metrics агент не возвращает, код его не досчитывает.
import type { SEVERITIES } from "../../config/validation.config";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { ValidationStepError } from "@/shared/lib/step-errors";

export type Severity = (typeof SEVERITIES)[number];

// Символьные границы цитаты в исходном тексте поста [start, end).
// Используются служебно внутри run-checker/dedup для Span-Overlap дедупа и не попадают в UI/БД.
export interface QuoteSpan {
  start: number;
  end: number;
}

// Одна находка чекера. reason — самодостаточное объяснение сути и механизма проблемы
// (единый стиль субагентов задаёт Validation_SubAgents_Base_Prompt); claimId — якорь
// утверждения паспорта claims[] (код аналитика).
export interface CheckerIssue {
  quote: string;
  paragraph?: string;
  claimId?: string;
  reason: string;
  severity: Severity;
  agreedByBoth?: boolean;
}

// Служебное расширение CheckerIssue с точными координатами цитаты для Span-Overlap дедупа.
export interface LocatedCheckerIssue extends CheckerIssue {
  span: QuoteSpan;
}

// Заключение чекера после валидации формы: то, что вернула модель (кроме служебного checkerId).
export interface CheckerConclusion {
  score: number;
  issues: CheckerIssue[];
}

// Строка внутри ValidationRun.checks[] на раунд. В БД попадают только живые заключения:
// упавший чекер роняет весь шаг валидации исключением (см. run-checker.ts), error-записей
// в checks[] не пишется; поля score/error nullable остаются для будущей цепочки раундов.
export interface CheckerEntry {
  checkerId: string;
  round: number;
  score: number | null;
  issues: CheckerIssue[];
  metrics: Record<string, number>;
  model: string | null;
  cost: number;
  promptVersion: string | null;
  basePromptVersion: string | null;
  attempts: number;
  droppedQuotes: number;
  error: string | null;
}

export interface CheckerSlotMeta {
  model: string;
  fallback: boolean;
  attempts: number;
  cost: number;
  durationMs: number;
}

// Результат одного запуска чекера (успех раннера): заключение + служебная оболочка.
export interface CheckerResult {
  conclusion: CheckerConclusion;
  model: string;
  cost: number;
  promptVersion: string;
  basePromptVersion: string;
  attempts: number;
  droppedQuotes: number;
  slotMeta?: { A: CheckerSlotMeta; B: CheckerSlotMeta };
}

// DI раннера чекеров: специфичный промт субагента + общий base грузит оркестратор
// (или тесты подменяют обоими); валидатор строит неgeneric-шаг сам.
export interface CheckerDeps {
  loadCheckerPrompt?: () => Promise<{ text: string; version: string }>;
  loadBasePrompt?: () => Promise<{ text: string; version: string }>;
  extractJsonObject?: (raw: string) => string | null;
  chat?: ChatFn;
  chatB?: ChatFn;
  onStepError?: (error: ValidationStepError) => void;
}
