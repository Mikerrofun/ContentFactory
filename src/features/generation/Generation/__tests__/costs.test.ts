import "dotenv/config";
import { test, after } from "node:test";
import { prisma } from "@/db/prisma";
import assert from "node:assert/strict";
import { runGeneration } from "../index";
import { judgeDrafts } from "../steps/judge";
import type { ChatFn } from "../../BodyGeneration/lib/chat-types";
import type { ChatTempFn } from "../steps/multi/types";
import type { Draft } from "../types/generation-flow.types";
import type { CostStep } from "@/features/pipeline/events";
import { extractEntryCost, type StepCostEntry } from "@/shared/lib/costs";

const draft = (label: Draft["label"]): Draft => ({
  label,
  text: `текст ${label}`,
  temperature: 0.8,
  instruction: "i",
  angleId: "a",
  pillars: ["p"],
  model: "m",
  fallback: false,
});

const chatResult = (cost: number) => ({ text: "x", model: "m", fallback: false, cost });

function baseDeps(recorded: Array<[CostStep, number]>) {
  return {
    assemble: async () => "prompt",
    createGeneratedPost: async () => "post1",
    persistPrompts: async () => {},
    saveResult: async () => {},
    recordCost: async (step: CostStep, cost: StepCostEntry) => {
      recorded.push([step, extractEntryCost(cost) ?? 0]);
    },
  };
}

const input = {
  pipelineRunId: "run1",
  pillar: "PROOF" as const,
  anchorId: "anc",
  topic: "тема",
  description: "тема",
  bundle: { anchor: { profile: { topic: "тема", text: "текст якоря" } } } as never,
  evalContext: {
    metrics: { coherence: 2, coverage: 3, legibility: 2, noise: 1, composite: 2 },
    reasoning: { coherence: "c", coverage: "cov", legibility: "l", noise: "n" },
  },
};

const judgeWithMocks = (drafts: Draft[], c: ChatFn) =>
  judgeDrafts("post1", drafts, c, {
    loadRules: async () => ({ rules: "rules", version: "v1" }),
    loadBasePrompt: async () => "base",
    loadTiebreakerPrompt: async () => "tiebreaker",
    createDraftJudge: async () => "dj1",
    saveStep: async () => {},
    setWinner: async () => {},
  });

after(() => prisma.$disconnect());

const okClean = async (_id: string, c: ChatFn) => {
  await c([{ role: "user", content: "clean" }]);
  return { text: "clean prompt", ok: true };
};

test("runGeneration: fail-fast без EvalKit — throw до assemble/cleaner", async () => {
  let assembledCalled = false;
  await assert.rejects(
    runGeneration({ ...input, evalContext: null as unknown as typeof input.evalContext }, {
      assemble: async () => {
        assembledCalled = true;
        return "prompt";
      },
      cleanPrompt: okClean,
    }),
    /EvalKit-контекст/,
  );
  assert.equal(assembledCalled, false);
});

test("runGeneration: цена cleaned/drafts/judge по шагам, события без cost и без title", async () => {
  const recorded: Array<[CostStep, number]> = [];
  const events: Array<Record<string, unknown>> = [];
  const chat: ChatFn = async (messages) => {
    const all = messages.map((m) => m.content).join("\n");
    if (all.includes("<draft")) {
      if (all.includes("Прошлая попытка невалидна")) {
        const labels = [...all.matchAll(/<draft label="(\d)">/g)].map((m) => m[1]);
        const winner = labels.sort()[0] ?? "1";
        return { text: JSON.stringify({ winner, justification: "ок" }), model: "m", fallback: false, cost: 0.04 };
      }
      return { text: "мусор без json", model: "m", fallback: false, cost: 0.01 };
    }
    return chatResult(0.05);
  };
  const chatCleaner: ChatFn = async () => chatResult(0.03);
  const chatTemp: ChatTempFn = async () => chatResult(0.02);

  await runGeneration(input, {
    ...baseDeps(recorded),
    chat,
    chatCleaner,
    chatTemp,
    cleanPrompt: okClean,
    generateDrafts: async (_clean, t) => {
      await t([{ role: "user", content: "d1" }], 0.8);
      await t([{ role: "user", content: "d2" }], 0.95);
      return [draft("1"), draft("2"), draft("3")];
    },
    judge: judgeWithMocks,
    onEvent: (evt) => { events.push(evt as unknown as Record<string, unknown>); },
  });

  // 3 попарных шага Round-Robin × (0.01 невалидная + 0.04 валидная) = 0.15
  assert.deepEqual(recorded, [
    ["cleaned", 0.03],
    ["drafts", 0.04],
    ["judge", 0.15],
  ]);
  assert.equal(events.some((e) => e.type === "title"), false);
  for (const e of events) {
    assert.equal("cost" in e, false, `событие ${String(e.type)} не должно нести cost`);
    assert.equal("totalCost" in e, false, `событие ${String(e.type)} не должно нести totalCost`);
  }
});

test("runGeneration: сбой drafts → частичная цена drafts пишется, ошибка пробрасывается", async () => {
  const recorded: Array<[CostStep, number]> = [];
  await assert.rejects(
    runGeneration(input, {
      ...baseDeps(recorded),
      chatCleaner: async () => chatResult(0.03),
      chatTemp: async () => chatResult(0.02),
      cleanPrompt: okClean,
      generateDrafts: async (_clean, t) => {
        await t([{ role: "user", content: "d1" }], 0.8);
        throw new Error("drafts boom");
      },
    }),
    /drafts boom/,
  );
  assert.deepEqual(recorded, [
    ["cleaned", 0.03],
    ["drafts", 0.02],
  ]);
});

test("runGeneration: сбой judge → частичная цена включает невалидные попытки", async () => {
  const recorded: Array<[CostStep, number]> = [];
  const chatJudge: ChatFn = async () => ({ text: "мусор", model: "m", fallback: false, cost: 0.01 });
  await assert.rejects(
    runGeneration(input, {
      ...baseDeps(recorded),
      chat: chatJudge,
      chatCleaner: async () => chatResult(0.03),
      chatTemp: async () => chatResult(0.02),
      cleanPrompt: okClean,
      generateDrafts: async (_clean, t) => {
        await t([{ role: "user", content: "d1" }], 0.8);
        return [draft("1"), draft("2"), draft("3")];
      },
      judge: judgeWithMocks,
    }),
    /валидный вердикт/,
  );
  const judge = recorded.find(([s]) => s === "judge");
  assert.ok(judge, "частичная цена judge должна быть записана");
  assert.ok(judge[1] >= 0.01, `ожидали накопленную цену попыток, получили ${judge[1]}`);
});
