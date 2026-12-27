// Контракты шага синтезатора валидации (сводка замечаний всех 5 чекеров раунда).
// Чистые структуры — без БД/сети; результат сохраняется в ValidationRun.summary.
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { CheckerEntry, Severity } from "../checkers/types";

export interface SynthesizedIssue {
  paragraph: string; // "P1".."Pn"
  quote: string; // дословная цитата из поста
  claimId?: string;
  checkers: string[]; // уникальные чекеры-источники
  severity: Severity; // max severity из слитых замечаний
  agreedByBoth: boolean; // подтверждено x2-ансамблем или >= 2 чекерами
  sourceIds: string[]; // ["I1", "I3"]
  reason: string; // самодостаточное объединённое описание без ссылок на номера правил
}

export interface SynthesizedDropped {
  sourceId: string;
  checkerId: string; // дописывает код по sourceId
  quote: string; // дописывает код по sourceId
  reason: string;
}

export interface ValidationSummary {
  round: number;
  inputCount: number; // сколько замечаний пришло на вход
  issues: SynthesizedIssue[];
  dropped: SynthesizedDropped[];
  degraded: boolean; // true только при кодовом fallback
  error: string | null; // причина деградации, если degraded=true
  model: string | null;
  cost: number;
  goodCost?: number;
  promptVersion: string | null;
  attempts: number;
}

// Подготовленное входное замечание с привязкой к абзацу, позицией в тексте и временным ID.
export interface PreparedSynthesizerIssue {
  id: string; // "I1".."In"
  paragraph: string; // "P1".."Pn"
  paragraphIndex: number; // 1-based индекс абзаца
  charStart: number; // позиция начала цитаты в исходном тексте
  checkerId: string;
  severity: Severity;
  agreedByBoth?: boolean;
  claimId?: string;
  quote: string;
  reason: string;
}

export interface SynthesizerInput {
  text: string;
  checks: CheckerEntry[];
  round?: number;
}

export interface SynthesizerDeps {
  loadSynthesizerPrompt?: () => Promise<{ text: string; version: string }>;
  extractJsonObject?: (raw: string) => string | null;
  chat?: ChatFn;
}
