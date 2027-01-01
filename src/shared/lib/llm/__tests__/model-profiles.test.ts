// Единый конфиг профилей: gemini-маршрут из src/config/model-profiles.ts и производный
// клиентский манифест карточек (RunLauncher) без ручного дублирования.
import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { chatWithFallback } from "@/shared/lib/llm";
import { runWithModelProfile } from "@/shared/lib/llm/model-profile-context";
import { MODEL_PROFILES } from "@/config/model-profiles";
import { MODEL_PROFILE_MANIFEST } from "@/config/model-profiles-manifest";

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

function contentChunk(text: string): string {
  return `data: ${JSON.stringify({
    choices: [{ delta: { content: text }, finish_reason: "stop" }],
    usage: { cost: 0.0001 },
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

test("gemini: цепочка/порог 64k/reasoning_effort из конфига; cleaner остаётся на OpenRouter", async (t) => {
  withEnv(t, {
    GEMINI_API_KEY: "test-gemini-key",
    GEMINI_BASE_URL: undefined,
    OPENROUTER_API_KEY: "test-openrouter-key",
    OPENROUTER_BASE_URL: "https://openrouter.test/api/v1",
  });
  const origFetch = globalThis.fetch;
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    calls.push({
      url: String(url),
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    });
    return sseResponse([contentChunk('{"ok":true}')]);
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  await runWithModelProfile("gemini", async () => {
    await chatWithFallback([{ role: "user", content: "drafts" }], { case: "drafts", maxTokens: 7_000 });
    await chatWithFallback([{ role: "user", content: "title" }], { case: "title", maxTokens: 7_000 });
    await chatWithFallback([{ role: "user", content: "cleaner" }], { case: "cleaner" });
  });

  assert.equal(calls[0].url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  assert.equal(calls[0].body.model, "gemini-helium");
  assert.equal(calls[0].body.max_tokens, 64_000, "порог max_tokens из конфига профиля");
  assert.equal(calls[0].body.reasoning_effort, "medium", "drafts → reasoning_effort из конфига");
  assert.equal(calls[1].body.reasoning_effort, "high", "остальные кейсы → default");

  assert.ok(calls[2].url.startsWith("https://openrouter.test/api/v1"), "cleaner gemini-профиль не уводит");
  assert.equal(calls[2].body.model, MODEL_PROFILES.base.cases.cleaner?.models[0]);
});

test("манифест карточек выводится из конфига и не содержит ручных рассинхронов", () => {
  const byId = Object.fromEntries(MODEL_PROFILE_MANIFEST.map((p) => [p.id, p]));
  assert.equal(byId.base.card, null);

  const gemini = byId.gemini.card;
  assert.ok(gemini);
  assert.deepEqual(gemini.chainGroups.map((g) => g.chain), [
    [...(MODEL_PROFILES.gemini.cases.drafts?.models ?? [])],
  ]);
  assert.ok(gemini.chainGroups[0].stages.includes("Punctuation"), "gemini реально уводит punctuation");
  assert.deepEqual(gemini.tariffs, []);

  const claudehub = byId.claudehub.card;
  assert.ok(claudehub);
  const allStages = claudehub.chainGroups.flatMap((g) => g.stages);
  assert.ok(allStages.includes("Cleaner · G2"));
  assert.ok(allStages.includes("Punctuation"));
  assert.ok(allStages.some((s) => s.includes("слот 2")), "drafts-слоты отражены в карточке");
  const models = claudehub.chainGroups.flatMap((g) => g.chain);
  assert.ok(models.includes("claude-sonnet-5-5"), "claude-sonnet-5-5 участвует в цепочках claudehub");
  assert.ok(models.includes("deepseek-v4.1-flash-1017"), "deepseek-v4.1-flash-1017 участвует в цепочках claudehub");
  assert.ok(claudehub.tariffs.some((t) => t.model === "gpt-6-astra" && t.outputPricePerMTok === 0.4));
});
