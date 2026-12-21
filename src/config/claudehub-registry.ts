// Per-case матрица профиля "claudehub": цепочка моделей на каждый кейс,
// потолки вывода и тарифы (USD за 1M токенов: вход / выход).
import type { ModelCase } from "./model-registry";

export type ClaudeHubModel =
  | "claude-opus-5"
  | "gpt-6-astra"
  | "kimi-k3.1-pro"
  | "qwen-3.8-max"
  | "qwen3-8-flash"
  | "minimax-m4";

export type ClaudeHubDraftSlot = "1" | "2" | "3";

export interface ClaudeHubModelSpec {
  maxOutputTokens: number;
  inputPricePerMTok: number;
  outputPricePerMTok: number;
}

export const CLAUDEHUB_MODELS: Record<ClaudeHubModel, ClaudeHubModelSpec> = {
  "claude-opus-5": { maxOutputTokens: 128_000, inputPricePerMTok: 0.4, outputPricePerMTok: 0.4 },
  "gpt-6-astra": { maxOutputTokens: 128_000, inputPricePerMTok: 0.4, outputPricePerMTok: 0.4 },
  "kimi-k3.1-pro": { maxOutputTokens: 128_000, inputPricePerMTok: 0.3, outputPricePerMTok: 0.3 },
  "qwen-3.8-max": { maxOutputTokens: 64_000, inputPricePerMTok: 0.06, outputPricePerMTok: 0.09 },
  "qwen3-8-flash": { maxOutputTokens: 131_072, inputPricePerMTok: 0.04, outputPricePerMTok: 0.1 },
  "minimax-m4": { maxOutputTokens: 8_192, inputPricePerMTok: 0.071, outputPricePerMTok: 0.071 },
};

// В профиле claudehub исключён только retrieve (EvalKit) — он остаётся на OpenRouter.
export const CLAUDEHUB_EXCLUDED_CASES: ReadonlySet<ModelCase> = new Set<ModelCase>(["retrieve"]);

// Гетерогенный drafts: слоты 1 и 3 — Opus, слот 2 — Astra.
const DRAFTS_CHAINS: Record<ClaudeHubDraftSlot, readonly ClaudeHubModel[]> = {
  "1": ["claude-opus-5", "gpt-6-astra", "kimi-k3.1-pro"],
  "2": ["gpt-6-astra", "claude-opus-5", "kimi-k3.1-pro"],
  "3": ["claude-opus-5", "gpt-6-astra", "kimi-k3.1-pro"],
};

// Чекеры x2 разведены по семействам: слот A и слот B — разные первичные модели топовой тройки.
const CLAUDEHUB_CASE_CHAINS: Record<Exclude<ModelCase, "retrieve">, readonly ClaudeHubModel[]> = {
  // chunking через профиль не запускается; цепочка как у основных этапов — для полноты карты.
  chunking: ["claude-opus-5", "gpt-6-astra", "kimi-k3.1-pro"],
  cleaner: ["qwen3-8-flash", "qwen-3.8-max", "gpt-6-astra"],
  drafts: DRAFTS_CHAINS["1"],
  generation: ["kimi-k3.1-pro", "gpt-6-astra", "claude-opus-5"],
  title: ["minimax-m4", "qwen3-8-flash", "gpt-6-astra"],
  analyst: ["gpt-6-astra", "claude-opus-5", "kimi-k3.1-pro"],
  groundedness: ["gpt-6-astra", "claude-opus-5", "kimi-k3.1-pro"],
  groundedness_ensemble_b: ["kimi-k3.1-pro", "claude-opus-5", "gpt-6-astra"],
  compliance: ["gpt-6-astra", "claude-opus-5", "kimi-k3.1-pro"],
  compliance_ensemble_b: ["claude-opus-5", "gpt-6-astra", "kimi-k3.1-pro"],
  voice_tone: ["gpt-6-astra", "claude-opus-5", "kimi-k3.1-pro"],
  voice_tone_ensemble_b: ["claude-opus-5", "gpt-6-astra", "kimi-k3.1-pro"],
  ai_tells: ["kimi-k3.1-pro", "claude-opus-5", "gpt-6-astra"],
  ai_tells_ensemble_b: ["gpt-6-astra", "claude-opus-5", "kimi-k3.1-pro"],
  structure: ["kimi-k3.1-pro", "claude-opus-5", "gpt-6-astra"],
  structure_ensemble_b: ["gpt-6-astra", "claude-opus-5", "kimi-k3.1-pro"],
  synthesizer: ["qwen-3.8-max", "qwen3-8-flash", "gpt-6-astra"],
  regenerator: ["claude-opus-5", "gpt-6-astra", "kimi-k3.1-pro"],
  punctuation: ["qwen3-8-flash", "qwen-3.8-max", "gpt-6-astra"],
};

// Цепочка моделей ClaudeHub для кейса; null — кейс остаётся на OpenRouter (retrieve).
export function getClaudeHubChain(
  modelCase: ModelCase,
  slotLabel?: ClaudeHubDraftSlot,
): readonly ClaudeHubModel[] | null {
  if (modelCase === "retrieve" || CLAUDEHUB_EXCLUDED_CASES.has(modelCase)) return null;
  if (modelCase === "drafts" && slotLabel) return DRAFTS_CHAINS[slotLabel];
  return CLAUDEHUB_CASE_CHAINS[modelCase];
}
