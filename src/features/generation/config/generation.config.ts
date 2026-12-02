// Константы генерации. Ничего не хардкодим в логике.

// Лимит output-токенов модели (сырые посты — нужно больше).
export const DEFAULT_MAX_TOKENS = 7000;

// Макс. длина заголовка (≤60, LESSONS L2).
export const TITLE_MAX_CHARS = 60;

// Порядок секций (§3). id = source-id.
export const SECTION_ORDER = [
  "00",
  "01",
  "02",
  "03",
  "04",
  "05",
  "06",
  "07",
  "08",
  "09",
] as const;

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
  "08": "few_shot",
  "09": "output",
};

// source-id → имена файлов в БД (PromptGenerationsFiles.name).
export const SECTION_SOURCES: Record<string, string[]> = {
  "00": [],
  "01": [],
  "02": ["GUARDRAILS", "PRODUCT_FACTS", "LESSONS", "humanizer", "anti_markers"],
  "03": ["VOICE", "VOICE_FINGERPRINT"],
  "04": ["PILLARS", "STYLE_TRANSLATION"],
  "05": ["STANDARD", "CONTENT_LEVELS", "TOPICS"],
  "06": ["copy-writing"],
  "07": ["biomarkers", "emotional_markers", "fear_markers"],
  "08": [],
  "09": [],
};

// Разделитель между файлами внутри одной секции.
export const SECTION_JOIN = "\n\n";