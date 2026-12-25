// Константы title-шага.
export const TITLE_MAX_CHARS = 60;

// Дедлайн шага генерации заголовка (мс); переопределяется env.
export const TITLE_STEP_TIMEOUT_MS = Number(process.env.TITLE_STEP_TIMEOUT_MS) || 5 * 60 * 1000;

// Попытки validate-цикла — RETRY_DEFAULTS.validateAttempts (shared).

export const TITLE_SECTION_ORDER = ["00", "01", "02", "03", "04", "05"] as const;

export const TITLE_SECTION_HEADERS: Record<string, string> = {
  "00": "role",
  "01": "body",
  "02": "skill",
  "03": "examples",
  "04": "static",
  "05": "output",
};

export const TITLE_STATIC_SOURCES = [
  "VOICE",
  "GUARDRAILS",
  "STANDARD",
  "VOICE_FINGERPRINT",
  "anti_markers",
];

export const TITLE_BASE_PROMPT_FILE = "Title_Base_Prompt";

// Title_Base_Prompt хранит секции 00 (## role) и 05 (## output) в одном файле.
export const TITLE_SECTION_SOURCES: Record<string, string[]> = {
  "00": [TITLE_BASE_PROMPT_FILE],
  "01": [],
  "02": ["title-skill"],
  "03": ["title-examples"],
  "04": TITLE_STATIC_SOURCES,
  "05": [],
};

export const TITLE_FILE_NAMES = [...new Set(Object.values(TITLE_SECTION_SOURCES).flat())];