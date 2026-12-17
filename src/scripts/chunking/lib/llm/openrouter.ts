import { chatText } from "../../../../shared/lib/llm/openrouter";
import { LLM_MAX_TOKENS, LLM_TEMPERATURE } from "./config";
import type { ChatJSONOptions, ChatMessage } from "./types";

// Снимаем markdown-обёртку, если модель всё же вернула ```json … ```.
function stripFences(text: string): string {
  const t = text.trim();
  if (!t.startsWith("```")) return t;
  return t.replace(/^```[a-zA-Z]*\s*/, "").replace(/```\s*$/, "").trim();
}

// Клиент OpenRouter через общий SSE-транспорт (TTFT/Idle): строгий JSON-ответ.
export async function chatJSON<T = unknown>(messages: ChatMessage[], opts: ChatJSONOptions = {}): Promise<T> {
  const maxTokens = opts.maxTokens ?? LLM_MAX_TOKENS;
  const res = await chatText(messages, {
    model: opts.model,
    temperature: opts.temperature ?? LLM_TEMPERATURE,
    maxTokens,
    responseFormat: { type: "json_object" },
    provider: opts.provider,
    signal: opts.signal,
  });

  try {
    return JSON.parse(stripFences(res.text)) as T;
  } catch {
    throw new Error(`OpenRouter: ответ не JSON: ${res.text.slice(0, 200)}`);
  }
}
