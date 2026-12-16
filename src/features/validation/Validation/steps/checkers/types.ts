// Контракты субагентов-чекеров валидации: находки, заключение и запись в ValidationRun.checks[].
// Чистые структуры — без БД/сети. Метрика прогона у чекера одна: score (решение владельца);
// блока metrics агент не возвращает, код его не досчитывает.
import type { SEVERITIES } from "../../config/validation.config";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";

export type Severity = (typeof SEVERITIES)[number];

// Одна находка чекера. reason — полное объяснение 4–6+ предложений (единый стиль субагентов
// задаёт Validation_SubAgents_Base_Prompt); отдельного поля-подсказки нет, как исправлять —
// часть того же объяснения. claimId — якорь утверждения паспорта claims[] (код аналитика);
// поле необязательно в форме, обязательно по смыслу у находок про утверждение реестра.
export interface CheckerIssue {
  quote: string;
  claimId?: string;
  reason: string;
  severity: Severity;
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

// Результат одного запуска чекера (успех раннера): заключение + служебная оболочка.
export interface CheckerResult {
  conclusion: CheckerConclusion;
  model: string;
  cost: number;
  promptVersion: string;
  basePromptVersion: string;
  attempts: number;
  droppedQuotes: number;
}

// DI раннера чекеров: специфичный промт субагента + общий base грузит оркестратор
// (или тесты подменяют обоими); валидатор строит неgeneric-шаг сам.
export interface CheckerDeps {
  loadCheckerPrompt?: () => Promise<{ text: string; version: string }>;
  loadBasePrompt?: () => Promise<{ text: string; version: string }>;
  extractJsonObject?: (raw: string) => string | null;
  chat?: ChatFn;
  chatB?: ChatFn;
  ensembleEnabled?: boolean;
}
