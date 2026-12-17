// Единый OpenRouter-клиент (OpenAI-совместимый): SSE-стриминг с детекцией зависаний (TTFT/Idle).
import { RetryableError, isRetryableStatus } from "@/shared/lib/net/with-retry";
import {
  DEFAULT_MAX_TOKENS,
  DEFAULT_STREAM_IDLE_MS,
  DEFAULT_STREAM_TTFT_MS,
} from "./config";
import type { ChatMessage, ChatResult, ChatTextOptions } from "./types";
import { ReasoningLoopDetector, ReasoningLoopError } from "./reasoning-loop";

interface OpenRouterStreamChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
    };
  }>;
  error?: { message?: string };
  usage?: { cost?: number };
}

export async function chatText(messages: ChatMessage[], opts: ChatTextOptions = {}): Promise<ChatResult> {
  const apiKey = opts.apiKey ?? process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("OPENROUTER_API_KEY не задан");
  if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const model = opts.model ?? "";
  const baseUrl = process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1";
  const maxTokens = opts.maxTokens ?? DEFAULT_MAX_TOKENS;
  const ttftTimeoutMs = opts.ttftTimeoutMs ?? DEFAULT_STREAM_TTFT_MS;
  const idleTimeoutMs = opts.idleTimeoutMs ?? DEFAULT_STREAM_IDLE_MS;
  const started = Date.now();
  const secs = () => `${((Date.now() - started) / 1000).toFixed(1)}s`;
  const tag = `[openrouter] ${model} provider=${opts.provider?.order.join(",") ?? "—"}`;
  console.log(`${tag} → stream max_tokens=${maxTokens} ttft=${Math.round(ttftTimeoutMs / 1000)}s idle=${Math.round(idleTimeoutMs / 1000)}s base=${baseUrl}`);

  const localCtrl = new AbortController();
  const combinedSignal = opts.signal
    ? AbortSignal.any([opts.signal, localCtrl.signal])
    : localCtrl.signal;

  let timeoutKind: "ttft" | "idle" | null = null;
  let ttftTimer: ReturnType<typeof setTimeout> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let receivedFirstToken = false;
  let reasoningChunks = 0;
  let content = "";
  let cost = 0;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  const loopDetector = new ReasoningLoopDetector();

  const clearTimers = () => {
    if (ttftTimer) { clearTimeout(ttftTimer); ttftTimer = null; }
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  };

  let onCombinedAbort: (() => void) | null = null;
  const abortPromise = new Promise<never>((_, reject) => {
    onCombinedAbort = () => reject(new DOMException("Aborted", "AbortError"));
    if (combinedSignal.aborted) {
      onCombinedAbort();
    } else {
      combinedSignal.addEventListener("abort", onCombinedAbort, { once: true });
    }
  });
  // Предотвращаем unhandledRejection, если стрим завершился штатно до срабатывания сигнала.
  abortPromise.catch(() => {});

  const armIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      timeoutKind = "idle";
      localCtrl.abort();
    }, idleTimeoutMs);
  };

  ttftTimer = setTimeout(() => {
    timeoutKind = "ttft";
    localCtrl.abort();
  }, ttftTimeoutMs);

  try {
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
        stream: true,
        ...(opts.provider ? { provider: opts.provider } : {}),
        ...(opts.responseFormat ? { response_format: opts.responseFormat } : {}),
      }),
      signal: combinedSignal,
    });

    if (!res.ok) {
      const status = res.status;
      const body = await res.text().catch(() => "");
      console.log(`${tag} ← ${status} ${secs()} ${body.slice(0, 200)}`);
      if (isRetryableStatus(status)) throw new RetryableError(`OpenRouter ${status}`, status);
      throw new Error(`OpenRouter ${status}: ${body.slice(0, 200)}`);
    }

    if (!res.body) {
      throw new Error("OpenRouter: отсутствует тело SSE-стрима");
    }

    reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let streamDone = false;

    const processLine = (rawLine: string): boolean => {
      const line = rawLine.trim();
      // SSE-комментарии (напр. `: OPENROUTER PROCESSING`) и пустые строки не сбрасывают таймеры:
      // зависший провайдер может слать keep-alive бесконечно, не отдавая ни одного токена.
      if (!line || line.startsWith(":")) return false;
      if (!line.startsWith("data:")) return false;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") return true;

      let chunk: OpenRouterStreamChunk;
      try {
        chunk = JSON.parse(payload) as OpenRouterStreamChunk;
      } catch {
        return false;
      }

      if (chunk.error) {
        const msg = chunk.error.message ?? "unknown";
        console.log(`${tag} ← stream error ${secs()} ${msg}`);
        throw new Error(`OpenRouter error: ${msg}`);
      }

      const delta = chunk.choices?.[0]?.delta;
      const deltaContent = typeof delta?.content === "string" ? delta.content : "";
      const deltaReasoning =
        typeof delta?.reasoning === "string"
          ? delta.reasoning
          : typeof delta?.reasoning_content === "string"
            ? delta.reasoning_content
            : "";

      if (deltaContent.length > 0 || deltaReasoning.length > 0) {
        if (!receivedFirstToken) {
          receivedFirstToken = true;
          if (ttftTimer) { clearTimeout(ttftTimer); ttftTimer = null; }
        }
        armIdleTimer();
        if (deltaContent.length > 0) {
          if (content.length === 0) loopDetector.disable();
          content += deltaContent;
        }
        if (deltaReasoning.length > 0) {
          reasoningChunks += 1;
          if (content.length === 0) {
            const loopMatch = loopDetector.push(deltaReasoning);
            if (loopMatch) {
              localCtrl.abort();
              const msg = `OpenRouter reasoning loop detected (period=${loopMatch.period}, repeats=${loopMatch.repeats}, elapsed=${secs()}, reasoningChars=${loopDetector.reasoningChars}, sample="${loopMatch.sample}")`;
              console.log(`${tag} ← ${msg}`);
              throw new ReasoningLoopError(msg, {
                period: loopMatch.period,
                repeats: loopMatch.repeats,
                reasoningChars: loopDetector.reasoningChars,
                sample: loopMatch.sample,
              });
            }
          }
        }
      }

      if (typeof chunk.usage?.cost === "number") {
        cost = chunk.usage.cost;
      }

      return false;
    };

    while (!streamDone) {
      const { value, done } = await Promise.race([reader.read(), abortPromise]);
      if (value) {
        buffer += decoder.decode(value, { stream: true });
      }
      if (done) {
        buffer += decoder.decode();
      }

      const lines = buffer.split(/\r?\n/);
      buffer = done ? "" : (lines.pop() ?? "");

      for (const line of lines) {
        if (processLine(line)) {
          streamDone = true;
          break;
        }
      }
      if (done) break;
    }
  } catch (err) {
    if (opts.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (err instanceof ReasoningLoopError) {
      throw err;
    }
    if (timeoutKind !== null) {
      // Ошибка стрим-таймаута НЕ RetryableError: withRetry не должен тратить 3 попытки на
      // одного и того же зависшего провайдера — chatWithFallback сразу переключится на следующего.
      const limitSec = Math.round((timeoutKind === "ttft" ? ttftTimeoutMs : idleTimeoutMs) / 1000);
      const label = timeoutKind === "ttft" ? "TTFT" : "Idle";
      const msg = `OpenRouter stream ${label} timeout (${limitSec}s; elapsed=${secs()}, chars=${content.length}, reasoningChunks=${reasoningChunks})`;
      console.log(`${tag} ← ${msg}`);
      throw new Error(msg);
    }
    throw err;
  } finally {
    clearTimers();
    if (onCombinedAbort) {
      combinedSignal.removeEventListener("abort", onCombinedAbort);
    }
    if (reader) {
      reader.cancel().catch(() => {});
    }
  }

  // Пустой ответ на длинном JSON (паспорт аналитика или исчерпание max_tokens в reasoning):
  // повтор на той же модели ситуацию не чинит -> обычная ошибка, chatWithFallback меняет провайдера/модель.
  if (!content) {
    console.log(`${tag} ← пустой ответ ${secs()} (reasoningChunks=${reasoningChunks})`);
    throw new Error("OpenRouter: пустой ответ модели (проверь max_tokens/лимиты модели)");
  }

  console.log(`${tag} ← 200 ${secs()} out=${content.length} chars reasoning=${reasoningChunks} cost=${cost}`);

  return { text: content, model, fallback: false, cost };
}
