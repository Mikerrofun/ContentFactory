// Конфиг retrieval-eval: модели judge, лимиты, версии, пути записи.
// Модели/лимиты берём из реестра моделей (дубли не хардкодим).
import { getCase } from "../../../config/model-registry";

// Judge: primary — DeepSeek 1214 (relace/fp4, deepinfra/fp8); fallback — GLM 5.3 Flash (wafer/us).
const judgeCase = getCase("retrieve");
export const JUDGE_MODEL = judgeCase.primary.model;
export const JUDGE_FALLBACK_MODEL = judgeCase.fallback.model;

// Версия промпта judge — пишется в final-отчёт.
export const JUDGE_PROMPT_VERSION = "retrieval-eval-judge-v2";

// Запас на reasoning у :free-моделей (как LLM_MAX_TOKENS в chunking).
export const JUDGE_MAX_TOKENS = 6500;

// Ретраи/валидация — RETRY_DEFAULTS (shared), своих значений нет.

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
