import { test } from "node:test";
import assert from "node:assert/strict";
import { embedBatch, resolveEmbedUsageCost } from "../index";
import type { EmbedRequest } from "../types";

const REQ: EmbedRequest = {
  model: "qwen/qwen3-embedding-8b",
  inputType: "search_document",
  dims: 4096,
};

test("resolveEmbedUsageCost: предпочитает прямой usage.cost, иначе считает по prompt_tokens/total_tokens и pricing", () => {
  const pricing = { inputPricePerMTok: 0.01, outputPricePerMTok: 0 };
  assert.deepEqual(
    resolveEmbedUsageCost({ cost: 0.0025, prompt_tokens: 100, total_tokens: 100 }, pricing),
    { cost: 0.0025, promptTokens: 100 },
  );
  const byPrompt = resolveEmbedUsageCost({ prompt_tokens: 1_000_000 }, pricing);
  assert.equal(byPrompt.promptTokens, 1_000_000);
  assert.ok(Math.abs(byPrompt.cost - 0.01) < 1e-12);

  const byTotal = resolveEmbedUsageCost({ total_tokens: 500_000 }, pricing);
  assert.equal(byTotal.promptTokens, 500_000);
  assert.ok(Math.abs(byTotal.cost - 0.005) < 1e-12);
});

test("embedBatch: сгоревшая попытка при ретрае (невалидная длина) учитывается через onCost, успешная — в result.cost", async () => {
  const costs: number[] = [];
  let call = 0;
  let capturedBody: Record<string, unknown> | null = null;
  const res = await embedBatch(["a", "b"], REQ, {
    apiKey: "test-key",
    retryAttempts: 2,
    retryBackoffMs: 0,
    onCost: (c) => costs.push(c),
    fetchFn: async (_url, init) => {
      call += 1;
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (call === 1) {
        return new Response(
          JSON.stringify({ data: [{ embedding: [0.1] }], usage: { prompt_tokens: 10, cost: 0.0005 } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          data: [{ embedding: [0.1, 0.2] }, { embedding: [0.3, 0.4] }],
          usage: { prompt_tokens: 20, cost: 0.001 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  assert.equal(res.attempts, 2);
  assert.equal(res.model, REQ.model);
  assert.equal(res.cost, 0.001);
  assert.equal(res.promptTokens, 20);
  assert.deepEqual(res.vectors, [[0.1, 0.2], [0.3, 0.4]]);
  assert.deepEqual(costs, [0.0005, 0.001]);
  assert.deepEqual(capturedBody?.["provider"], {
    order: ["primeintellect/bf16", "deepinfra/us"],
    allow_fallbacks: false,
  });
});

test("embedBatch: per-attempt timeoutMs ретраится, внешний signal.aborted останавливает немедленно", async () => {
  let calls = 0;
  const res = await embedBatch(["only"], REQ, {
    apiKey: "test-key",
    timeoutMs: 25,
    retryAttempts: 2,
    retryBackoffMs: 0,
    fetchFn: async (_url, init) => {
      calls += 1;
      if (calls === 1) {
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
            once: true,
          });
        });
      }
      return new Response(
        JSON.stringify({ data: [{ embedding: [1, 2] }], usage: { prompt_tokens: 5, cost: 0.0002 } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });
  assert.equal(calls, 2);
  assert.equal(res.attempts, 2);
  assert.equal(res.cost, 0.0002);

  const ctrl = new AbortController();
  let abortCalls = 0;
  ctrl.abort();
  await assert.rejects(
    embedBatch(["only"], REQ, {
      apiKey: "test-key",
      signal: ctrl.signal,
      retryAttempts: 3,
      retryBackoffMs: 0,
      fetchFn: async () => {
        abortCalls += 1;
        throw new Error("should not be called");
      },
    }),
    (err: Error) => err.name === "AbortError",
  );
  assert.equal(abortCalls, 0);
});
