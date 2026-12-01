// Конфиг retrieval-eval: модели judge, лимиты, версии, пути записи.
// Модели/лимиты берём из config/env (дубли не хардкодим).
import { config } from "../../../config/env";

// Judge переиспользует модели LLM-прохода: primary ernie 5.5 → fallback glm 5.3 flash.
export const JUDGE_MODEL = config.LLM_MODEL;
export const JUDGE_FALLBACK_MODEL = config.LLM_FALLBACK_MODEL;

// Версия промпта judge — пишется в final-отчёт.
export const JUDGE_PROMPT_VERSION = "retrieval-eval-judge-v1";

// Запас на reasoning у :free-моделей (как LLM_MAX_TOKENS в chunking).
export const JUDGE_MAX_TOKENS = 6500;

// Основная модель: 3 попытки с бэкоффом; фоллбэк — без ретраев.
export const JUDGE_ATTEMPTS = 3;
export const JUDGE_BACKOFF_MS = 1000;

// Повтор запроса при невалидном ответе (тем же промптом).
export const JUDGE_VALIDATE_ATTEMPTS = 3;

// Корни записи (относительно cwd — `npm run retrieve` из корня репо).
export const EVAL_TRACKER_DIR = "docs/System/Retrieval/eval/tracker";
export const EVAL_FINAL_DIR = "docs/System/Retrieval/eval/final";

// Формат имени файла: <anchorId>.<YYYY-MM-DD_HH-mm-ss>.md
export function evalFileName(anchorId: string, date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  return `${anchorId}.${stamp}.md`;
}