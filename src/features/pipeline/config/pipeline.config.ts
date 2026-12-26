// Константы пайплайна: таймауты и пороги очистки «зомби-прогонов» (BeforeLearning §2.3).
export const PIPELINE_RUN_TIMEOUT_MS = Number(process.env.PIPELINE_RUN_TIMEOUT_MS) || 60 * 60 * 1000;

export const STALE_SWEEP_MAX_AGE_MINUTES = 70;

export const STALE_SWEEP_COOLDOWN_MS = 30_000;

export const STALE_SWEEP_STATUSES = ["pending", "retrieved", "evaluated"] as const;
