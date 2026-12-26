// Статические мок-данные вкладки «Статистика» (Этап 1, без запросов к БД/API).
// Структура повторяет блоки из docs/System/Learning/plan/02-Statistics/StatisticsPlan.md.
import type {
  AngleStat,
  CheckerScore,
  InventoryStats,
  PillarVerdict,
  ReservedMetric,
  StatsMock,
  StatsPeriod,
  TrendPoint,
} from "../model/stats.types";

const round = (value: number, digits = 2) => Number(value.toFixed(digits));

const STEP_BASE: ReadonlyArray<{ id: string; label: string; sharePct: number }> = [
  { id: "eval", label: "Eval — оценка контекста", sharePct: 4 },
  { id: "cleaned", label: "Cleaner — чистка черновиков", sharePct: 9 },
  { id: "drafts", label: "Drafts — 3 черновика", sharePct: 34 },
  { id: "judge", label: "Judge — слепой судья", sharePct: 12 },
  { id: "validation", label: "Validation — 5 чекеров", sharePct: 21 },
  { id: "regeneration", label: "Regeneration — перегенерация", sharePct: 12 },
  { id: "punctuation", label: "Punctuation — пунктуация", sharePct: 5 },
  { id: "title", label: "Title — заголовок", sharePct: 3 },
];

const CHECKERS: ReadonlyArray<CheckerScore> = [
  { id: "groundedness", label: "Groundedness", avgScore: 0.88, agreedPct: 91 },
  { id: "compliance", label: "Compliance", avgScore: 0.92, agreedPct: 84 },
  { id: "voice_tone", label: "Voice & Tone", avgScore: 0.79, agreedPct: 72 },
  { id: "ai_tells", label: "AI Tells", avgScore: 0.75, agreedPct: 68 },
  { id: "structure", label: "Structure", avgScore: 0.85, agreedPct: 88 },
];

const PILLAR_VERDICTS: ReadonlyArray<PillarVerdict> = [
  { pillar: "PROOF", passPct: 64, warnPct: 24, failPct: 12 },
  { pillar: "METHOD", passPct: 58, warnPct: 29, failPct: 13 },
  { pillar: "TRUST", passPct: 66, warnPct: 26, failPct: 8 },
  { pillar: "HUMAN", passPct: 57, warnPct: 31, failPct: 12 },
];

const ANGLES_BASE: ReadonlyArray<Omit<AngleStat, "wins">> = [
  { id: "facts", label: "facts", winRatePct: 22 },
  { id: "problem-solution", label: "problem-solution", winRatePct: 19 },
  { id: "scene", label: "scene", winRatePct: 18 },
  { id: "curiosity", label: "curiosity", winRatePct: 16 },
  { id: "conversational", label: "conversational", winRatePct: 14 },
  { id: "anti-myth", label: "anti-myth", winRatePct: 11 },
];

const INVENTORY: InventoryStats = {
  byType: [
    { type: "case", label: "Кейсы", total: 184, humanFinal: 9 },
    { type: "knowledge", label: "Знания", total: 97, humanFinal: null },
    { type: "fact", label: "Факты", total: 241, humanFinal: null },
    { type: "best", label: "Эталоны BEST", total: 63, humanFinal: 18 },
    { type: "swipe", label: "Свайпы", total: 58, humanFinal: null },
    { type: "audience", label: "Аудитория", total: 12, humanFinal: null },
  ],
  runway: [
    { pillar: "PROOF", fresh: 46, runwayWeeks: 6.5 },
    { pillar: "METHOD", fresh: 38, runwayWeeks: 5.4 },
    { pillar: "TRUST", fresh: 52, runwayWeeks: 7.4 },
    { pillar: "HUMAN", fresh: 27, runwayWeeks: 3.9 },
  ],
  topChunks: [
    { id: "case_0412", topic: "Протокол утренней диагностики", type: "case", useCount: 11, depletionPct: 82 },
    { id: "fact_0178", topic: "Разбор ошибки в расчёте дозы", type: "fact", useCount: 9, depletionPct: 71 },
    { id: "know_0093", topic: "Метод трёх точек контроля", type: "knowledge", useCount: 8, depletionPct: 64 },
    { id: "swipe_0021", topic: "Отзыв: 6 недель без срывов", type: "swipe", useCount: 7, depletionPct: 58 },
  ],
};

const RESERVED: ReadonlyArray<ReservedMetric> = [
  {
    id: "editorial",
    stage: "Этап 3",
    title: "Редакционная эффективность",
    description:
      "Acceptance Rate недельных сетов, Human Edit Distance и карта зональных правок копирайтера.",
    preview: "HED 24% · принято 5 из 7 · чаще правят финал",
  },
  {
    id: "self-learning",
    stage: "Этап 5",
    title: "Эффективность самообучения",
    description:
      "Воронка правил (candidate → active → veto), дельта HED после включения правил и откатов промптов.",
    preview: "12 правил · 3 активных · 1 вето",
  },
];

interface PeriodPreset {
  label: string;
  days: number;
  runs: number;
  generated: number;
  spend: number;
  avgDurationSec: number;
  p95DurationSec: number;
  spendDeltaPct: number;
  effectiveCostDeltaPct: number;
  fallbackPct: number;
  updatedLabel: string;
  trend: TrendPoint[];
}

const PRESETS: Record<StatsPeriod, PeriodPreset> = {
  "7d": {
    label: "7 дней",
    days: 7,
    runs: 21,
    generated: 17,
    spend: 2.84,
    avgDurationSec: 412,
    p95DurationSec: 689,
    spendDeltaPct: 6.4,
    effectiveCostDeltaPct: -4.1,
    fallbackPct: 11.8,
    updatedLabel: "25 дек, 12:40",
    trend: [
      { label: "Пн", spendUsd: 0.31, runs: 2, avgDurationSec: 398 },
      { label: "Вт", spendUsd: 0.44, runs: 3, avgDurationSec: 421 },
      { label: "Ср", spendUsd: 0.52, runs: 4, avgDurationSec: 405 },
      { label: "Чт", spendUsd: 0.38, runs: 3, avgDurationSec: 389 },
      { label: "Пт", spendUsd: 0.55, runs: 3, avgDurationSec: 436 },
      { label: "Сб", spendUsd: 0.29, runs: 2, avgDurationSec: 372 },
      { label: "Вс", spendUsd: 0.35, runs: 4, avgDurationSec: 448 },
    ],
  },
  "30d": {
    label: "30 дней",
    days: 30,
    runs: 90,
    generated: 73,
    spend: 12.07,
    avgDurationSec: 398,
    p95DurationSec: 655,
    spendDeltaPct: 3.2,
    effectiveCostDeltaPct: -2.6,
    fallbackPct: 9.4,
    updatedLabel: "25 дек, 08:15",
    trend: [
      { label: "Нед. 1", spendUsd: 2.18, runs: 17, avgDurationSec: 402 },
      { label: "Нед. 2", spendUsd: 2.51, runs: 19, avgDurationSec: 391 },
      { label: "Нед. 3", spendUsd: 2.44, runs: 18, avgDurationSec: 409 },
      { label: "Нед. 4", spendUsd: 2.7, runs: 20, avgDurationSec: 386 },
      { label: "Нед. 5", spendUsd: 2.24, runs: 16, avgDurationSec: 401 },
    ],
  },
  "90d": {
    label: "90 дней",
    days: 90,
    runs: 260,
    generated: 211,
    spend: 35.35,
    avgDurationSec: 404,
    p95DurationSec: 672,
    spendDeltaPct: 8.6,
    effectiveCostDeltaPct: 1.2,
    fallbackPct: 10.2,
    updatedLabel: "25 дек, 00:10",
    trend: [
      { label: "Окт", spendUsd: 11.42, runs: 82, avgDurationSec: 411 },
      { label: "Ноя", spendUsd: 12.07, runs: 90, avgDurationSec: 398 },
      { label: "Дек", spendUsd: 11.86, runs: 88, avgDurationSec: 404 },
    ],
  },
};

function buildFailures(totalFailed: number) {
  const count = (share: number) => Math.round(totalFailed * share);
  const rows = [
    { step: "cleaner", count: count(0.45) },
    { step: "drafts", count: count(0.3) },
    { step: "title", count: count(0.15) },
    { step: "eval", count: Math.max(totalFailed - count(0.45) - count(0.3) - count(0.15), 0) },
  ];
  return rows
    .filter((row) => row.count > 0)
    .map((row) => ({ ...row, sharePct: Math.round((row.count / totalFailed) * 100) }));
}

export function getStatsMock(period: StatsPeriod): StatsMock {
  const preset = PRESETS[period];
  const { runs, generated, spend, days } = preset;
  const failed = runs - generated;

  const kpi: StatsMock["kpi"] = {
    totalSpendUsd: round(spend),
    spendDeltaPct: preset.spendDeltaPct,
    avgSuccessCostUsd: round(spend / runs, 3),
    effectiveCostUsd: round(spend / generated, 3),
    effectiveCostDeltaPct: preset.effectiveCostDeltaPct,
    generatedPosts: generated,
    totalRuns: runs,
    failedRuns: failed,
    successRatePct: round((generated / runs) * 100, 1),
    avgDurationSec: preset.avgDurationSec,
    p95DurationSec: preset.p95DurationSec,
    weeklyForecastUsd: round((spend / days) * 7),
    monthlyForecastUsd: round((spend / days) * 30),
  };

  const regDone = Math.round(runs * 0.67);
  const regSkipped = Math.round(runs * 0.24);
  const regFailed = Math.max(runs - regDone - regSkipped, 0);

  return {
    period,
    periodLabel: preset.label,
    updatedLabel: preset.updatedLabel,
    kpi,
    stepCosts: STEP_BASE.map((step) => ({
      ...step,
      avgUsd: round((spend * step.sharePct) / 100 / runs, 3),
    })),
    trend: preset.trend,
    reliability: {
      funnel: [
        { id: "total", label: "Всего прогонов", count: runs },
        { id: "retrieved", label: "Контекст собран", count: runs },
        { id: "evaluated", label: "Eval пройден", count: runs - Math.max(1, Math.round(failed * 0.25)) },
        { id: "generated", label: "Пост сгенерирован", count: generated },
        { id: "failed", label: "Упало", count: failed },
      ],
      failuresByStep: buildFailures(failed),
      lastErrors: [
        {
          id: "err-1",
          ago: "12 мин назад",
          runId: "run_8f31c2",
          step: "drafts",
          message: "все 3 черновика отклонены судьёй — пустой победитель",
        },
        {
          id: "err-2",
          ago: "1 ч назад",
          runId: "run_7c02aa",
          step: "cleaner",
          message: "пустой ответ модели после двух ретраев",
        },
        {
          id: "err-3",
          ago: "3 ч назад",
          runId: "run_6a11d9",
          step: "title",
          message: "заголовок длиннее 80 символов после 3 попыток",
        },
      ],
      fallbackPct: preset.fallbackPct,
      regeneration: { done: regDone, skipped: regSkipped, failed: regFailed, surgicalPct: 64, avgAntiDelta: 1.8 },
      punctuation: {
        done: Math.round(runs * 0.9),
        clean: Math.round(runs * 0.43),
        failed: Math.round(runs * 0.09),
        avgScore: 0.86,
        avgErrors: 2.4,
        avgDurationMs: 1840,
      },
    },
    quality: {
      verdicts: { passPct: 62, warnPct: 27, failPct: 11, total: generated },
      byPillar: PILLAR_VERDICTS.map((row) => ({ ...row })),
      checkers: CHECKERS.map((row) => ({ ...row })),
      topIssues: [
        { code: "M05", label: "маркер-штамп в финале", count: Math.max(Math.round(generated * 0.35), 1) },
        { code: "C04", label: "обобщение без примера", count: Math.max(Math.round(generated * 0.29), 1) },
        { code: "VT-02", label: "voice_tone: канцелярит", count: Math.max(Math.round(generated * 0.24), 1) },
        { code: "ST-07", label: "structure: шаблонный CTA", count: Math.max(Math.round(generated * 0.18), 1) },
        { code: "AI-11", label: "ai_tells: «важно отметить»", count: Math.max(Math.round(generated * 0.18), 1) },
      ],
      angles: ANGLES_BASE.map((angle) => ({
        ...angle,
        wins: Math.max(Math.round((generated * angle.winRatePct) / 100), 1),
      })),
      eval: { coherence: 0.82, coverage: 0.86, legibility: 0.9, noise: 0.14, composite: 0.81 },
      profiles: [
        {
          id: "base",
          label: "Base",
          runs: Math.round(runs * 0.43),
          successRatePct: 78,
          avgCostUsd: 0.131,
          avgDurationSec: 436,
          passPct: 58,
        },
        {
          id: "gemini",
          label: "Gemini",
          runs: Math.round(runs * 0.33),
          successRatePct: 86,
          avgCostUsd: 0.142,
          avgDurationSec: 372,
          passPct: 66,
        },
        {
          id: "claudehub",
          label: "ClaudeHub",
          runs: runs - Math.round(runs * 0.43) - Math.round(runs * 0.33),
          successRatePct: 80,
          avgCostUsd: 0.148,
          avgDurationSec: 401,
          passPct: 62,
        },
      ],
    },
    inventory: INVENTORY,
    reserved: [...RESERVED],
  };
}
