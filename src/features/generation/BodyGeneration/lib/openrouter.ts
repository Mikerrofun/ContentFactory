// OpenRouter-клиент (OpenAI-совместимый): текстовое завершение.
import { RetryableError, isRetryableStatus } from "@/shared/lib/net/with-retry";
import { DEFAULT_MAX_TOKENS } from "../config/generation.config";
import type { ChatMessage, ChatResult, ChatTextOptions } from "./chat-types";

interface OpenRouterChatResponse {
  choices?: Array<{ message?: { content?: string | null } }>;
  error?: { message?: string };
  usage?: { cost?: number };
}

export async function chatText(messages: ChatMessage[], opts: ChatTextOptions = {}): Promise<ChatResult> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("OPENROUTER_API_KEY не задан");

  const model = opts.model ?? "";
  const baseUrl = process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1";
  const maxTokens = opts.maxTokens ?? DEFAULT_MAX_TOKENS;
  const started = Date.now();
  const secs = () => `${((Date.now() - started) / 1000).toFixed(1)}s`;
  const tag = `[openrouter] ${model} provider=${opts.provider?.order.join(",") ?? "—"}`;
  console.log(`${tag} → max_tokens=${maxTokens} base=${baseUrl}`);

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: opts.temperature ?? 0,
      max_tokens: maxTokens,
      ...(opts.provider ? { provider: opts.provider } : {}),
      ...(opts.responseFormat ? { response_format: opts.responseFormat } : {}),
    }),
    signal: opts.signal,
  });

  if (!res.ok) {
    const status = res.status;
    const body = await res.text().catch(() => "");
    console.log(`${tag} ← ${status} ${secs()} ${body.slice(0, 200)}`);
    if (isRetryableStatus(status)) throw new RetryableError(`OpenRouter ${status}`, status);
    throw new Error(`OpenRouter ${status}: ${body.slice(0, 200)}`);
  }

  const json = (await res.json()) as OpenRouterChatResponse;
  if (json.error) {
    console.log(`${tag} ← error ${secs()} ${json.error.message ?? "unknown"}`);
    throw new Error(`OpenRouter error: ${json.error.message ?? "unknown"}`);
  }

  const content = json.choices?.[0]?.message?.content;
  // Пустой ответ на длинном JSON (паспорт аналитика): повтор на той же модели ситуацию
  // не чинит, а сжигает минуты (GLM: пустые ответы по 55-130с x3 ретрая x3 validate-попытки).
  // Обычная ошибка -> withRetry не повторяет, chatWithFallback сразу уходит на fallback-модель.
  if (!content) {
    console.log(`${tag} ← пустой ответ ${secs()}`);
    throw new Error("OpenRouter: пустой ответ модели (проверь max_tokens/лимиты модели)");
  }

  // Стоимость: usage.cost если есть (платные), иначе 0 (free-модели).
  const cost = typeof json.usage?.cost === "number" ? json.usage.cost : 0;
  console.log(`${tag} ← 200 ${secs()} out=${content.length} chars cost=${cost}`);

  return { text: content, model, fallback: false, cost };
}
