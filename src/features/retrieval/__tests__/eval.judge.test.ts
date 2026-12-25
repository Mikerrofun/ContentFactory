import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeBundle } from "../eval/judge";
import { JUDGE_MODEL } from "../eval/config";
import type { BundleResult } from "../types/retrieval.types";

function bundle(): BundleResult {
  return {
    context: "## Якорь\nanchor text",
    chunks: [],
    composition: { anchor: 1, knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
    counters: {
      recallCore: 0, recallSpices: 0, union: 0, dedup: 0,
      gate: 0, mmr: 0, rerankOut: 0, context: 1,
    },
    truncated: false,
    anchor: {
      id: "A",
      profile: {
        id: "A", type: "knowledge", text: "anchor text", topic: null, pillars: [],
        sScheme: null, closingType: null, format: null, fearClosed: [], markers: null,
        emotion: null, depletion: 0, embedding: null, factEmbeddings: null,
      },
    },
    proxy: {
      typeCoverage: 0,
      perType: { knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
      nearDupSurvived: 0,
      paragraphDupSurvived: 0,
    },
  };
}

const valid = {
  coherence: 3, coverage: 2, legibility: 2, noise: 1,
  reasoning: { coherence: "ok", coverage: "ok", legibility: "ok", noise: "ok" },
};

const ok = (data: unknown, cost = 0) => ({ data, cost });
const loadSystemPrompt = async () => "eval judge system prompt";

test("judge: валидный ответ парсится", async () => {
  const res = await judgeBundle(bundle(), null, {
    loadSystemPrompt,
    primary: async () => ok(valid, 0.5),
    fallback: async () => ok(valid),
  });
  assert.equal(res.answer.coherence, 3);
  assert.equal(res.model, JUDGE_MODEL);
  assert.equal(res.fallback, false);
  assert.equal(res.cost, 0.5);
});

test("judge: невалид → повтор тем же промптом, затем успех", async () => {
  let calls = 0;
  const res = await judgeBundle(bundle(), null, {
    loadSystemPrompt,
    primary: async () => {
      calls += 1;
      return calls === 1 ? ok({ coherence: 9 }) : ok(valid); // 1-й ответ вне 0–3
    },
    fallback: async () => ok(valid),
  });
  assert.equal(calls, 2);
  assert.equal(res.answer.legibility, 2);
});

test("judge: все попытки невалидны → throw", async () => {
  await assert.rejects(
    () =>
      judgeBundle(bundle(), null, {
        loadSystemPrompt,
        primary: async () => ok({ coherence: 9 }),
        fallback: async () => ok({ coherence: 9 }),
      }),
    /невалидный ответ/,
  );
});

test("judge: при исчерпании попыток частичная цена попыток висит на ошибке (err.cost)", async () => {
  let caught: (Error & { cost?: number }) | null = null;
  try {
    await judgeBundle(bundle(), null, {
      loadSystemPrompt,
      primary: async () => ok({ coherence: 9 }, 0.1),
      fallback: async () => ok({ coherence: 9 }, 0.1),
    });
  } catch (e) {
    caught = e as Error & { cost?: number };
  }
  assert.ok(caught, "ошибка должна быть выброшена");
  assert.match(caught.message, /невалидный ответ/);
  assert.ok(Math.abs((caught.cost ?? 0) - 0.3) < 1e-9, `ожидали ~0.3, получили ${caught.cost}`);
});
