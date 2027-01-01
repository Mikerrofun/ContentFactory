// Профиль "claudehub": все кейсы, кроме retrieve (EvalKit), идут в ClaudeHub по per-case цепочке
// (src/config/claudehub-registry.ts) без отката на OpenRouter; цена — по usage.cost или per-model тарифу.
import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { chatWithFallback } from "@/shared/lib/llm";
import { runWithModelProfile } from "@/shared/lib/llm/model-profile-context";

const encoder = new TextEncoder();

function sseResponse(chunks: string[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function contentChunk(text: string, usage?: Record<string, unknown>): string {
  return `data: ${JSON.stringify({
    choices: [{ delta: { content: text }, finish_reason: "stop" }],
    ...(usage ? { usage } : {}),
  })}\n\ndata: [DONE]\n\n`;
}

function withEnv(t: { after: (fn: () => void) => void }, patch: Record<string, string | undefined>) {
  const prev: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(patch)) {
    prev[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("claudehub drafts: opus недоступен → gpt-6-astra, max_tokens≤128k, цена по токенам usage", async (t) => {
  withEnv(t, {
    CLAUDEHUB_API_KEY: "test-claudehub-key",
    CLAUDEHUB_BASE_URL: undefined,
    OPENROUTER_API_KEY: "test-openrouter-key",
  });
  const origFetch = globalThis.fetch;
  const calls: Array<{ url: string; auth: string | null; body: Record<string, unknown> }> = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      url: String(url),
      auth: headers.Authorization ?? null,
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    });
    if (calls.length === 1) {
      return new Response("bad model", { status: 400 });
    }
    return sseResponse([
      contentChunk("готовый черновик", { prompt_tokens: 1000, completion_tokens: 2000 }),
    ]);
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const res = await runWithModelProfile("claudehub", () =>
    chatWithFallback([{ role: "user", content: "напиши" }], {
      case: "drafts",
      maxTokens: 164_000,
      retryAttempts: 1,
    }),
  );

  assert.equal(calls.length, 2, "opus (400) → сразу gpt-6-astra без OpenRouter");
  assert.equal(calls[0].url, "https://api.claudehub.fun/v1/chat/completions");
  assert.equal(calls[0].auth, "Bearer test-claudehub-key");
  assert.equal(calls[0].body.model, "claude-opus-5");
  assert.equal(calls[1].body.model, "gpt-6-astra");
  assert.equal(calls[1].body.max_tokens, 128_000, "max_tokens клампится до 128k");
  assert.equal(calls[1].body.provider, undefined, "provider в ClaudeHub не передаётся");
  assert.equal(calls[1].body.reasoning_effort, undefined, "reasoning_effort в ClaudeHub не передаётся");

  assert.equal(res.model, "gpt-6-astra");
  assert.equal(res.fallback, true);
  assert.equal(res.text, "готовый черновик");
  assert.ok(
    typeof res.cost === "number" && Math.abs(res.cost - 0.0012) < 1e-12,
    `цена = (1000+2000)/1e6*0.4, получено ${res.cost}`,
  );
});

test("claudehub: retrieve остаётся на OpenRouter, cleaner/title/generation идут в ClaudeHub per-case цепочкой", async (t) => {
  withEnv(t, {
    CLAUDEHUB_API_KEY: "test-claudehub-key",
    CLAUDEHUB_BASE_URL: undefined,
    OPENROUTER_API_KEY: "test-openrouter-key",
    OPENROUTER_BASE_URL: "https://openrouter.test/api/v1",
  });
  const origFetch = globalThis.fetch;
  const urls: string[] = [];
  const models: string[] = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    urls.push(String(url));
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
    models.push(body.model ?? "");
    return sseResponse([contentChunk('{"ok":true}', { cost: 0.0005 })]);
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  await runWithModelProfile("claudehub", async () => {
    await chatWithFallback([{ role: "user", content: "1" }], { case: "cleaner" });
    await chatWithFallback([{ role: "user", content: "2" }], { case: "retrieve" });
    await chatWithFallback([{ role: "user", content: "3" }], { case: "title" });
    await chatWithFallback([{ role: "user", content: "4" }], { case: "generation" });
  });

  assert.equal(urls[0], "https://api.claudehub.fun/v1/chat/completions", "cleaner → ClaudeHub");
  assert.ok(urls[1].startsWith("https://openrouter.test/api/v1"), "retrieve (EvalKit) → OpenRouter");
  assert.equal(urls[2], "https://api.claudehub.fun/v1/chat/completions", "title → ClaudeHub");
  assert.equal(urls[3], "https://api.claudehub.fun/v1/chat/completions", "Judge (generation) → ClaudeHub");
  assert.equal(models[0], "deepseek-v4.1-flash-1017");
  assert.equal(models[2], "gpt-6-astra");
  assert.equal(models[3], "kimi-k3.1-pro");
});

test("claudehub: без usage cost не считается; usage.cost прокси проходит как есть; без ключа — понятная ошибка", async (t) => {
  withEnv(t, { CLAUDEHUB_API_KEY: "test-claudehub-key", CLAUDEHUB_BASE_URL: undefined });
  const origFetch = globalThis.fetch;
  let usage: Record<string, unknown> | undefined;
  globalThis.fetch = (async () => sseResponse([contentChunk("ответ", usage)])) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const noUsage = await runWithModelProfile("claudehub", () =>
    chatWithFallback([{ role: "user", content: "a" }], { case: "punctuation" }),
  );
  assert.equal(noUsage.cost, undefined, "нет usage и cost → цена не считается");

  usage = { cost: 0.00042 };
  const withCost = await runWithModelProfile("claudehub", () =>
    chatWithFallback([{ role: "user", content: "b" }], { case: "punctuation" }),
  );
  assert.equal(withCost.cost, 0.00042, "usage.cost прокси — приоритетнее оценки по токенам");

  withEnv(t, { CLAUDEHUB_API_KEY: undefined });
  await assert.rejects(
    () =>
      runWithModelProfile("claudehub", () =>
        chatWithFallback([{ role: "user", content: "c" }], { case: "analyst" }),
      ),
    /CLAUDEHUB_API_KEY не задан/,
  );
});
