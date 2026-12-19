// Юнит-тесты SSE-стриминга OpenRouter (TTFT/Idle таймауты, игнорирование `: OPENROUTER PROCESSING`,
// reasoning-чанки и переключение провайдеров той же модели в chatWithFallback без 3 ретраев на зависшем).
import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { chatText, chatWithFallback } from "@/shared/lib/llm";
import { isRetryableError } from "@/shared/lib/net/with-retry";

const encoder = new TextEncoder();

function sseStream(events: Array<{ delayMs?: number; chunk: string }>, keepOpen = false): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const evt of events) {
        if (evt.delayMs && evt.delayMs > 0) {
          await new Promise((r) => setTimeout(r, evt.delayMs));
        }
        try {
          controller.enqueue(encoder.encode(evt.chunk));
        } catch {
          return;
        }
      }
      if (!keepOpen) {
        try {
          controller.close();
        } catch {
          // already cancelled
        }
      }
    },
  });
}

function makeSseResponse(stream: ReadableStream<Uint8Array>): Response {
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

test("chatText (SSE): собирает delta.content, usage.cost и reasoning (reasoning сбрасывает таймеры, но не попадает в text)", async (t) => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  t.after(() => {
    process.env.OPENROUTER_API_KEY = prevKey;
  });

  const origFetch = globalThis.fetch;
  const captured: { body: Record<string, unknown> | null } = { body: null };
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    captured.body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return makeSseResponse(
      sseStream([
        { delayMs: 25, chunk: ": OPENROUTER PROCESSING\n\n" },
        // Reasoning приходит до истечения TTFT (60ms) и сбрасывает таймер, затем ещё reasoning до истечения Idle (60ms)
        { delayMs: 10, chunk: `data: ${JSON.stringify({ choices: [{ delta: { reasoning: "думаю..." } }] })}\n\n` },
        { delayMs: 35, chunk: `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "ещё шаг" } }] })}\n\n` },
        // Контент разбит на чанки и неполную SSE-строку
        { delayMs: 35, chunk: `data: ${JSON.stringify({ choices: [{ delta: { content: '{"ok":' } }] })}\n` },
        { delayMs: 10, chunk: `\ndata: ${JSON.stringify({ choices: [{ delta: { content: "true}" } }], usage: { cost: 0.0123 } })}\n\n` },
        { delayMs: 5, chunk: "data: [DONE]\n\n" },
      ]),
    );
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const res = await chatText([{ role: "user", content: "ping" }], {
    model: "test/model",
    ttftTimeoutMs: 60,
    idleTimeoutMs: 60,
  });

  assert.equal(captured.body?.stream, true, "запрос должен включать stream: true");
  assert.equal(res.text, '{"ok":true}', "reasoning не должен попадать в итоговый text");
  assert.equal(res.cost, 0.0123);
  assert.equal(res.model, "test/model");
});

test("chatText (SSE): `: OPENROUTER PROCESSING` НЕ сбрасывает TTFT и бросает не-retryable ошибку", async (t) => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  t.after(() => {
    process.env.OPENROUTER_API_KEY = prevKey;
  });

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    makeSseResponse(
      sseStream(
        [
          { delayMs: 15, chunk: ": OPENROUTER PROCESSING\n\n" },
          { delayMs: 15, chunk: ": OPENROUTER PROCESSING\n\n" },
          { delayMs: 15, chunk: ": OPENROUTER PROCESSING\n\n" },
          { delayMs: 15, chunk: ": OPENROUTER PROCESSING\n\n" },
        ],
        true,
      ),
    )) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  let caught: unknown = null;
  try {
    await chatText([{ role: "user", content: "ping" }], {
      model: "test/hung",
      ttftTimeoutMs: 55,
      idleTimeoutMs: 55,
    });
  } catch (e) {
    caught = e;
  }

  assert.ok(caught instanceof Error, "должна быть выброшена ошибка");
  assert.match(caught.message, /TTFT timeout/);
  assert.equal(isRetryableError(caught), false, "TTFT timeout не должен ретраиться на том же провайдере");
});

test("chatText (SSE): Idle timeout после первого токена бросает не-retryable ошибку с диагностикой", async (t) => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  t.after(() => {
    process.env.OPENROUTER_API_KEY = prevKey;
  });

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    makeSseResponse(
      sseStream(
        [
          { delayMs: 5, chunk: `data: ${JSON.stringify({ choices: [{ delta: { content: "начало" } }] })}\n\n` },
          { delayMs: 25, chunk: ": OPENROUTER PROCESSING\n\n" },
          { delayMs: 25, chunk: ": OPENROUTER PROCESSING\n\n" },
        ],
        true,
      ),
    )) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  let caught: unknown = null;
  try {
    await chatText([{ role: "user", content: "ping" }], {
      model: "test/idle",
      ttftTimeoutMs: 100,
      idleTimeoutMs: 45,
    });
  } catch (e) {
    caught = e;
  }

  assert.ok(caught instanceof Error);
  assert.match(caught.message, /Idle timeout/);
  assert.match(caught.message, /chars=6/);
  assert.equal(isRetryableError(caught), false, "Idle timeout не должен быть RetryableError");
});

test("chatWithFallback: TTFT timeout на 1-м провайдере сразу переключает на 2-й провайдер той же модели без 3 ретраев", async (t) => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  t.after(() => {
    process.env.OPENROUTER_API_KEY = prevKey;
  });

  const calls: Array<{ model: string; provider: string }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      model: string;
      provider?: { order?: string[] };
    };
    const prov = body.provider?.order?.[0] ?? "—";
    calls.push({ model: body.model, provider: prov });

    if (prov === "anyscale") {
      // Первый провайдер зависает (только keep-alive)
      return makeSseResponse(sseStream([{ delayMs: 10, chunk: ": OPENROUTER PROCESSING\n\n" }], true));
    }

    // Второй провайдер той же модели отвечает валидным JSON
    return makeSseResponse(
      sseStream([
        {
          delayMs: 5,
          chunk: `data: ${JSON.stringify({ choices: [{ delta: { content: '{"issues":[]}' } }], usage: { cost: 0.004 } })}\n\n`,
        },
        { chunk: "data: [DONE]\n\n" },
      ]),
    );
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const res = await chatWithFallback([{ role: "user", content: "check" }], {
    case: "compliance",
    responseFormat: { type: "json_object" },
    ttftTimeoutMs: 45,
    idleTimeoutMs: 45,
    retryAttempts: 3,
  });

  assert.equal(res.fallback, false, "должна ответить основная модель на втором провайдере");
  assert.equal(res.text, '{"issues":[]}');
  assert.equal(res.cost, 0.004);
  assert.equal(calls.length, 2, "ровно 1 попытка на зависшем anyscale и немедленный переход на modelrun/fp4");
  assert.equal(calls[0].provider, "anyscale");
  assert.equal(calls[1].provider, "modelrun/fp4");
  assert.equal(calls[0].model, calls[1].model);
});

test("chatWithFallback: round-robin при 2 провайдерах (A -> B, макс 2 попытки) до перехода на fallback-модель", async (t) => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  t.after(() => {
    process.env.OPENROUTER_API_KEY = prevKey;
  });

  const calls: Array<{ model: string; provider: string }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      model: string;
      provider?: { order?: string[] };
    };
    const prov = body.provider?.order?.[0] ?? "—";
    calls.push({ model: body.model, provider: prov });

    if (body.model === "deepseek/deepseek-v4.1-flash-1214") {
      // Все провайдеры основной модели зависают
      return makeSseResponse(sseStream([], true));
    }

    // Fallback-модель отвечает успешно
    return makeSseResponse(
      sseStream([
        { chunk: `data: ${JSON.stringify({ choices: [{ delta: { content: '{"issues":[]}' } }], usage: { cost: 0.002 } })}\n\n` },
        { chunk: "data: [DONE]\n\n" },
      ]),
    );
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const res = await chatWithFallback([{ role: "user", content: "check" }], {
    case: "compliance",
    responseFormat: { type: "json_object" },
    ttftTimeoutMs: 30,
    idleTimeoutMs: 30,
    retryAttempts: 3,
  });

  assert.equal(res.fallback, true);
  assert.deepEqual(
    calls.slice(0, 2).map((c) => c.provider),
    ["anyscale", "modelrun/fp4"],
    "ровно один проход по паре провайдеров (A -> B, максимум 2 попытки на модель без возврата на упавший)",
  );
  assert.equal(calls.length, 3, "2 попытки на primary + 1 успешная на fallback");
});

test("chatText (SSE): finish_reason === 'length' даже при непустом content → throw не-retryable ошибки", async (t) => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  t.after(() => {
    process.env.OPENROUTER_API_KEY = prevKey;
  });

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    makeSseResponse(
      sseStream([
        { chunk: `data: ${JSON.stringify({ choices: [{ delta: { content: "Обрезанный на полусло" }, finish_reason: "length" }] })}\n\n` },
        { chunk: "data: [DONE]\n\n" },
      ]),
    )) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  let caught: unknown = null;
  try {
    await chatText([{ role: "user", content: "пиши пост" }], {
      model: "test/truncated",
      maxTokens: 100,
    });
  } catch (e) {
    caught = e;
  }

  assert.ok(caught instanceof Error, "должна быть выброшена ошибка при finish_reason=length");
  assert.match(caught.message, /finish_reason=length/);
  assert.equal(isRetryableError(caught), false, "обрезка по лимиту не должна ретраиться на том же провайдере");
});

test("chatWithFallback: fallback получает исходные messages без второго user-сообщения и клампит maxTokens по потолку провайдера", async (t) => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  t.after(() => {
    process.env.OPENROUTER_API_KEY = prevKey;
  });

  const seen: Array<{ model: string; provider: string; maxTokens?: number; messages: Array<{ role: string; content: string }> }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      model: string;
      max_tokens?: number;
      provider?: { order?: string[] };
      messages: Array<{ role: string; content: string }>;
    };
    const prov = body.provider?.order?.[0] ?? "—";
    seen.push({ model: body.model, provider: prov, maxTokens: body.max_tokens, messages: body.messages });

    if (body.model === "deepseek/deepseek-v4.1-flash-1214") {
      return makeSseResponse(
        sseStream([
          { chunk: `data: ${JSON.stringify({ choices: [{ delta: { content: "обрыв" }, finish_reason: "length" }] })}\n\n` },
          { chunk: "data: [DONE]\n\n" },
        ]),
      );
    }

    return makeSseResponse(
      sseStream([
        { chunk: `data: ${JSON.stringify({ choices: [{ delta: { content: "готовый пост" }, finish_reason: "stop" }] })}\n\n` },
        { chunk: "data: [DONE]\n\n" },
      ]),
    );
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const inputMessages = [
    { role: "system" as const, content: "sys" },
    { role: "user" as const, content: "task" },
  ];

  const res = await chatWithFallback(inputMessages, {
    case: "drafts",
    maxTokens: 164_000,
    retryAttempts: 1,
  });

  assert.equal(res.fallback, true);
  assert.equal(res.text, "готовый пост");
  assert.equal(seen.length, 3, "anyscale + modelrun/fp4 (оба обрезаны) → fallback deepseek-1017");
  assert.equal(seen[0].provider, "anyscale");
  assert.equal(seen[0].maxTokens, 164_000, "anyscale получает полные 164_000");
  assert.equal(seen[1].provider, "modelrun/fp4");
  assert.equal(seen[1].maxTokens, 131_072, "modelrun/fp4 клампится до своего потолка 131_072");
  assert.deepEqual(
    seen[2].messages,
    inputMessages,
    "fallback должен получать исходные messages без дописки второго user-сообщения",
  );
});
