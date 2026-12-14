// Контракты оркестратора Validation (RunValidation) и оболочки паспорта для БД.
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type { PassportMetrics, TextPassport } from "../steps/analyst/types";

// Вход оркестратора — контракт ядра из ValidationPlan §6, суженный до аналитика:
// без бандла (его получит чекер groundedness) и без системных контекстов PILLARS/VOICE.
export interface RunValidationInput {
  text: string;
  title?: string | null;
  pillar: Pillar;
  topic: string | null;
  format: string | null;
  generatedPostId: string | null;
  pipelineRunId: string | null;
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
export interface RunValidationOutput {
  validationRunId: string | null;
  passport: TextPassport | null;
  metrics: PassportMetrics | null;
  model: string | null;
  cost: number;
  error: string | null;
}

export interface ValidationDeps {
  // DI на уровне оркестратора (паттерн Generation): chat собирается здесь с кейсом analyst.
  chat?: import("@/features/generation/BodyGeneration/lib/chat-types").ChatFn;
  loadAnalystPrompt?: () => Promise<{ text: string; version: string }>;
  loadMarkerRules?: () => Promise<import("@/scripts/chunking/lib/markers/regex-markers").MarkerRule[]>;
  extractJsonObject?: (raw: string) => string | null;
  persistValidationRun?: (
    report: {
      generatedPostId: string | null;
      pipelineRunId: string | null;
      pillar: Pillar;
      inputText: string;
      analysis: AnalysisEntry[];
    },
  ) => Promise<string | null>;
  recordCost?: (step: import("@/features/pipeline/events").CostStep, cost: number) => Promise<void>;
  onEvent?: (evt: import("@/features/pipeline/events").PipelineEvent) => void;
}
