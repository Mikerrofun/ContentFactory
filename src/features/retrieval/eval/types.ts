// Контракты retrieval-eval (оценка качества сборки бандла). Чистые структуры — без БД/сети.
import { z } from "zod";
import type { Composition, Counters } from "../types/retrieval.types";

// Стадии воронки, для которых собирается trace-снимок (значения — из существующих массивов шагов).
export type TraceStage = "recall" | "rrf" | "depletion" | "mmr" | "rerankOut";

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

// Полный trace по 5 стадиям (собирается при EVAL_KIT_ENABLED, для judge/tracker/final).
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

// Результат judge + фактически использованная модель.
export interface JudgeResult {
  answer: JudgeAnswer;
  model: string;
  fallback: boolean;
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
}

// Финальный отчёт: tracker-снимок + 5 метрик + разбор модели.
export interface FinalReport {
  tracker: TrackerSnapshot;
  metrics: EvalMetrics;
  reasoning: Record<keyof JudgeScores, string>;
  judgeModel: string;
  promptVersion: string;
}

// Итог evalRetrieve. При сбое judge: ok=false, metrics=null, error заполнен; tracker остаётся.
export interface EvalResult {
  ok: boolean;
  metrics: EvalMetrics | null;
  reasoning: Record<keyof JudgeScores, string> | null;
  judgeModel: string | null;
  error: string | null;
  trackerPath: string | null;
  finalPath: string | null;
}