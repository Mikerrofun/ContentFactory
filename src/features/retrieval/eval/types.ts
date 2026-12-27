// Контракты retrieval-eval (оценка качества сборки бандла). Чистые структуры — без БД/сети.
import { z } from "zod";
import type { Composition, Counters, ProxyMetrics } from "../types/retrieval.types";

// Стадии воронки v6, для которых собирается trace-снимок (значения — из готовых массивов шагов).
export type TraceStage = "recallCore" | "recallSpices" | "union" | "dedup" | "gate" | "mmr" | "rerank" | "cap";

// Один элемент снапшота стадии: без текста чанка, только id/type/score.
export interface TraceItem {
  id: string;
  type: string;
  score: number;
}

// Снимок одной стадии воронки: `stage` — имя стадии (метка), `items` — кандидаты на ней.
export interface TraceStageSnapshot {
  stage: TraceStage;
  items: TraceItem[];
}

// Полный trace по стадиям v6 (собирается при EVAL_KIT_ENABLED, для judge/tracker/final).
export type Trace = TraceStageSnapshot[];

// 4 шкалы judge (целые 0–3). Направление единое: «3 = лучше».
// noise: 3 = ЧИЩЕ (меньше лишнего/near-dup) — чтобы composite «больше = лучше» был единообразным.
export interface JudgeScores {
  // coherence — бандл как единое целое вокруг якоря, без противоречий и ухода в тему.
  coherence: number;
  // coverage — полнота слоёв обвязки (ядро/фактура + best + swipe + fact + audience): собрана/дырявая.
  coverage: number;
  // legibility — понятна ли структура ролей (якорь/донор/эталон не слиплись).
  legibility: number;
  // noise — лишнее/near-dup от MMR; ВЫШЕ БАЛЛ = ЧИЩЕ.
  noise: number;
}

// Zod-схема ответа judge (источник валидации + вывода JudgeAnswer).
export const judgeAnswerSchema = z.object({
  coherence: z.number().int().min(0).max(3),
  coverage: z.number().int().min(0).max(3),
  legibility: z.number().int().min(0).max(3),
  noise: z.number().int().min(0).max(3),
  reasoning: z.object({
    coherence: z.string(),
    coverage: z.string(),
    legibility: z.string(),
    noise: z.string(),
  }),
});

// Сырой ответ judge: 4 оценки + разбор по каждой шкале (выводится из схемы).
export type JudgeAnswer = z.infer<typeof judgeAnswerSchema>;

// Результат judge + фактически использованная модель + стоимость (USD; free → 0) + попытки.
export interface JudgeResult {
  answer: JudgeAnswer;
  model: string;
  fallback: boolean;
  cost: number;
  goodCost?: number;
  wastedCost?: number;
  attempts?: number;
}

// 5 метрик eval: 4 шкалы + composite (среднее).
export interface EvalMetrics extends JudgeScores {
  composite: number;
}

// Детерминированный снимок (пишется первым, всегда при включённом eval).
export interface TrackerSnapshot {
  date: string; // ISO
  anchorId: string;
  composition: Composition;
  counters: Counters;
  truncated: boolean;
  trace: Trace | null;
  proxy: ProxyMetrics;
}

// Финальный отчёт: tracker-снимок + 5 метрик + разбор модели + стоимость (USD).
export interface FinalReport {
  tracker: TrackerSnapshot;
  metrics: EvalMetrics;
  reasoning: Record<keyof JudgeScores, string>;
  judgeModel: string;
  promptVersion: string;
  cost: number;
}

// Итог evalRetrieve. При сбое judge: ok=false, metrics=null, error заполнен; снимок сохранён.
export interface EvalResult {
  ok: boolean;
  metrics: EvalMetrics | null;
  reasoning: Record<keyof JudgeScores, string> | null;
  judgeModel: string | null;
  error: string | null;
  // Стоимость judge (USD; free → 0). Для блока стоимости на фронте.
  cost: number;
  goodCost?: number;
  wastedCost?: number;
  fallback?: boolean;
  attempts?: number;
  durationMs?: number;
}

// ─────────────────────────── Запись в БД (EvalRun) ───────────────────────────

// Плоская строка EvalRun (скалярные поля; Json-поля — как есть).
// Маппер снимок+отчёт→row — чистый (без БД), тестируется в db.test.
export interface EvalRunRow {
  pipelineRunId?: string | null;
  anchorId?: string | null;
  composition?: Composition | null;
  counters?: Counters | null;
  truncated?: boolean | null;
  trace?: Trace | null;
  proxy?: ProxyMetrics | null;
  coherence?: number | null;
  coverage?: number | null;
  legibility?: number | null;
  noise?: number | null;
  composite?: number | null;
  reasoning?: Record<string, string> | null;
  judgeModel?: string | null;
  promptVersion?: string | null;
  error?: boolean;
  errorMsg?: string | null;
}

// Единая строка прогона: снимок всегда; метрики — при успехе (report), иначе null + error.
export function toEvalRunRow(
  s: TrackerSnapshot,
  report: FinalReport | null,
  errorMsg?: string,
  pipelineRunId?: string | null,
): EvalRunRow {
  const base: EvalRunRow = {
    pipelineRunId: pipelineRunId ?? null,
    anchorId: s.anchorId,
    composition: s.composition,
    counters: s.counters,
    truncated: s.truncated,
    trace: s.trace,
    proxy: s.proxy,
    error: report ? false : true,
  };
  if (!report) return { ...base, errorMsg: errorMsg ?? "unknown" };
  return {
    ...base,
    coherence: report.metrics.coherence,
    coverage: report.metrics.coverage,
    legibility: report.metrics.legibility,
    noise: report.metrics.noise,
    composite: report.metrics.composite,
    reasoning: report.reasoning,
    judgeModel: report.judgeModel,
    promptVersion: report.promptVersion,
  };
}