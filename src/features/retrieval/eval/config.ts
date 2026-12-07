// Конфиг retrieval-eval: модели judge, лимиты, версии, пути записи.
// Модели/лимиты берём из реестра моделей (дубли не хардкодим).
import { getCase } from "../../../config/model-registry";

// Judge: primary — DeepSeek 1017 (sail-research); fallback — GLM 5.3 Flash (wafer/us).
const judgeCase = getCase("retrieve");
export const JUDGE_MODEL = judgeCase.primary.model;
export const JUDGE_FALLBACK_MODEL = judgeCase.fallback.model;

// Версия промпта judge — пишется в final-отчёт.
export const JUDGE_PROMPT_VERSION = "retrieval-eval-judge-v2";

// Запас на reasoning у :free-моделей (как LLM_MAX_TOKENS в chunking).
export const JUDGE_MAX_TOKENS = 6500;

// Основная модель: 3 попытки с бэкоффом; фоллбэк — без ретраев.
export const JUDGE_ATTEMPTS = 3;
export const JUDGE_BACKOFF_MS = 1000;

// Повтор запроса при невалидном ответе (тем же промптом).
export const JUDGE_VALIDATE_ATTEMPTS = 3;

// Корневой дедлайн judge (G-eval): при зависании LLM judge падает по AbortError, а не висит.
export const EVAL_RUN_TIMEOUT_MS = Number(process.env.EVAL_RUN_TIMEOUT_MS) || 5 * 60 * 1000;

// Корень записи отчёта (относительно cwd — `npm run retrieve` из корня репо).
export const EVAL_REPORT_DIR = "docs/System/Retrieval/eval/report";

// Формат имени файла: <anchorId>.<YYYY-MM-DD_HH-mm-ss>.md
export function evalFileName(anchorId: string, date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  return `${anchorId}.${stamp}.md`;
}
