// Константы генерации тела. Общие дефолты OpenRouter SSE реэкспортируются из shared/lib/llm.
export {
  DEFAULT_MAX_TOKENS,
  DEFAULT_STREAM_IDLE_MS,
  DEFAULT_STREAM_TTFT_MS,
  MODEL_PROVIDER_MAX_ATTEMPTS,
} from "@/shared/lib/llm/config";

// Порядок секций. id = source-id.
// Сначала 100% статические секции (02–07) ради межпрогонного и внутрипрогонного KV-кэша,
// затем динамика прогона (00 роль/задача, 01 бандл) и финал (09 output). Пустая секция 08 удалена.
export const SECTION_ORDER = ["02", "03", "04", "05", "06", "07", "00", "01", "09"] as const;

// Единый source-id → XML-тег (используется и в sections, и в assemble).
export const SECTION_HEADERS: Record<string, string> = {
  "00": "role",
  "01": "bundle",
  "02": "hard_rules",
  "03": "voice",
  "04": "structure",
  "05": "formatting",
  "06": "copywriting",
  "07": "dictionaries",
  "09": "output",
};

export const BODY_BASE_PROMPT_FILE = "Body_Base_Prompt";

// source-id → имена файлов в БД (PromptGenerationsFiles.name).
// Body_Base_Prompt хранит и секцию 00 (## role), и секцию 09 (## output) в одном файле.
export const SECTION_SOURCES: Record<string, string[]> = {
  "00": [BODY_BASE_PROMPT_FILE],
  "01": [],
  "02": ["GUARDRAILS", "LESSONS", "humanizer", "anti_markers"],
  "03": ["VOICE", "VOICE_FINGERPRINT"],
  "04": ["PILLARS", "STYLE_TRANSLATION"],
  "05": ["STANDARD"],
  "06": ["copy-writing"],
  "07": ["biomarkers", "emotional_markers"],
  "09": [],
};

// Разделитель между файлами внутри одной секции.
export const SECTION_JOIN = "\n\n";