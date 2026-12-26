// Конфиг retrieval-eval: модели judge, лимиты, версии.
// Модели/лимиты берём из реестра моделей (дубли не хардкодим).
import { getCase } from "../../../config/model-registry";

// Judge: primary — DeepSeek 1214 (relace/fp4, deepinfra/fp8); fallback — GLM 5.3 Flash (wafer/us).
const judgeCase = getCase("retrieve");
export const JUDGE_MODEL = judgeCase.primary.model;
export const JUDGE_FALLBACK_MODEL = judgeCase.fallback.model;

// Имя промпта EvalKit в таблице ValidationFiles.
export const EVAL_JUDGE_PROMPT_FILE = "Eval_Judge_Prompt";

// Версия промпта judge — пишется в final-отчёт и подставляется в {{promptVersion}}.
export const JUDGE_PROMPT_VERSION = "retrieval-eval-judge-v2";

// Запас на reasoning у :free-моделей (как LLM_MAX_TOKENS в chunking).
export const JUDGE_MAX_TOKENS = 6500;

// Ретраи/валидация — RETRY_DEFAULTS (shared), своих значений нет.

// Корневой дедлайн judge (G-eval): при зависании LLM judge падает по AbortError, а не висит.
export const EVAL_RUN_TIMEOUT_MS = Number(process.env.EVAL_RUN_TIMEOUT_MS) || 5 * 60 * 1000;
