// Контракты оркестратора Validation (RunValidation) и оболочки паспорта для БД.
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type { PassportMetrics, TextPassport } from "../steps/analyst/types";
import type { CheckerEntry } from "../steps/checkers/types";
import type { ValidationVerdict } from "../steps/checkers/verdict";
import type { ValidationSummary } from "../steps/synthesizer/types";
import type { ValidationProgress } from "../../lib/persist-validation";

// Вход оркестратора — контракт ядра из ValidationPlan §6.
// Аналитик бандл не видит (описывает текст из текста); bundleContext нужен только
// субагенту groundedness и уходит только ему. Без системных контекстов PILLARS/VOICE.
export interface RunValidationInput {
  text: string;
  title?: string | null;
  pillar: Pillar;
  topic: string | null;
  format: string | null;
  generatedPostId: string | null;
  pipelineRunId: string | null;
  // Собранная строка контекста бандла прогона (то, что видела генерация).
  // Пуст/отсутствует — шаг валидации падает целиком (groundedness без бандла не работает,
  // пустого заключения дальше не уходит).
  bundleContext?: string | null;
}

// Запись внутри ValidationRun.analysis (раунд 1; второй раунд допишется позже в ту же строку).
export interface AnalysisEntry {
  round: number;
  model: string;
  cost: number;
  promptVersion: string;
  passport: TextPassport;
}

// Отчёт оркестратора. В Shadow пайплайн его игнорирует, кроме логирования:
// null-паспорт означает «шаг деградировал, пост не затронут».
// checks/verdict — заключения субагентов и вердикт кодом (пусто/null до чекеров и при падении аналитика).
export interface RunValidationOutput {
  validationRunId: string | null;
  passport: TextPassport | null;
  metrics: PassportMetrics | null;
  model: string | null;
  cost: number;
  error: string | null;
  checks: CheckerEntry[];
  verdict: ValidationVerdict | null;
  summary?: ValidationSummary | null;
}

export interface ValidationDeps {
  // DI на уровне оркестратора (паттерн Generation): chat собирается здесь с кейсом analyst.
  chat?: import("@/features/generation/BodyGeneration/lib/chat-types").ChatFn;
  loadAnalystPrompt?: () => Promise<{ text: string; version: string }>;
  loadMarkerRules?: () => Promise<import("@/scripts/chunking/lib/markers/regex-markers").MarkerRule[]>;
  extractJsonObject?: (raw: string) => string | null;
  // Субагенты-чеки: специфичный промт groundedness и общий base-промт субагентов.
  // Дефолты — loader'ы из ValidationFiles; подменяются в тестах.
  loadGroundednessPrompt?: () => Promise<{ text: string; version: string }>;
  loadCompliancePrompt?: () => Promise<{ text: string; version: string }>;
  loadVoiceTonePrompt?: () => Promise<{ text: string; version: string }>;
  loadAiTellsPrompt?: () => Promise<{ text: string; version: string }>;
  loadStructurePrompt?: () => Promise<{ text: string; version: string }>;
  // Полный GUARDRAILS из PromptGenerationsFiles — третья часть system compliance.
  loadGuardrails?: () => Promise<{ text: string; version: string }>;
  loadSubAgentsBasePrompt?: () => Promise<{ text: string; version: string }>;
  loadSynthesizerPrompt?: () => Promise<{ text: string; version: string }>;
  ensembleEnabled?: boolean;
  persistValidationRun?: (
    report: {
      generatedPostId: string | null;
      pipelineRunId: string | null;
      pillar: Pillar;
      inputText: string;
      analysis: AnalysisEntry[];
      checks: CheckerEntry[];
      verdict: ValidationVerdict | null;
      summary?: ValidationSummary | null;
      progress?: ValidationProgress | null;
    },
  ) => Promise<string | null>;
  recordCost?: (step: import("@/features/pipeline/events").CostStep, cost: number) => Promise<void>;
  onEvent?: (evt: import("@/features/pipeline/events").PipelineEvent) => void;
}
