import test from "node:test";
import assert from "node:assert/strict";
import { POST_FACTS_MAX } from "@/features/depletion/config/depletion.config";
import { factVerdictKey } from "@/features/depletion/lib/math";
import { checkFactCandidates } from "@/features/depletion/steps/check-facts";
import { extractPostFacts } from "@/features/depletion/steps/extract-post-facts";
import type { ScoredFactCandidate } from "@/features/depletion/types/depletion.types";
import type { ChatFn, ChatMessage } from "@/shared/lib/llm/types";

function makeCandidates(): ScoredFactCandidate[] {
  return [
    {
      pairId: "P1",
      chunkId: "CASE_0025",
      chunkType: "case",
      entityPassport: "из Молдовы; итог: 100 000 руб/мес",
      factIndex: 0,
      chunkFact: "Герой из Молдовы вышел на 100 000 руб/мес.",
      bestPostFact: "Герой вышел на 100 000 руб/мес.",
      factSim: 0.85,
      pairScore: 0.86,
      decision: "llm_checked",
    },
    {
      pairId: "P2",
      chunkId: "KNOW-0004",
      chunkType: "knowledge",
      entityPassport: "не должен передаваться в sources",
      factIndex: 3,
      chunkFact: "Поисковые системы изменили правила для ссылочных сайтов.",
      bestPostFact: "Правила монетизации меняются.",
      factSim: 0.58,
      pairScore: 0.6,
      decision: "llm_checked",
    },
    {
      pairId: "P3",
      chunkId: "CASE_0002",
      chunkType: "case",
      entityPassport: "бывший сисадмин; было: 50 000 руб/мес; итог: 500 000 руб/мес",
      factIndex: 0,
      chunkFact: "Автор кейса — бывший сисадмин.",
      bestPostFact: "Герой раньше был сисадмином.",
      factSim: 0.62,
      pairScore: 0.65,
      decision: "llm_checked",
    },
    {
      pairId: "P4",
      chunkId: "CASE_0025",
      chunkType: "case",
      entityPassport: "из Молдовы; итог: 100 000 руб/мес",
      factIndex: 2,
      chunkFact: "Герой совмещал сайты с основной работой системным администратором.",
      bestPostFact: "Герой совмещал проекты с работой.",
      factSim: 0.72,
      pairScore: 0.75,
      decision: "llm_checked",
    },
    {
      pairId: "P5",
      chunkId: "CASE_0002",
      chunkType: "case",
      entityPassport: "бывший сисадмин; было: 50 000 руб/мес; итог: 500 000 руб/мес",
      factIndex: 1,
      chunkFact: "На связке сайтов и арбитража доход превысил 500 000 руб/мес.",
      bestPostFact: "Доход вырос до 100 000 руб/мес.",
      factSim: 0.55,
      pairScore: 0.59,
      decision: "llm_checked",
    },
  ];
}

test("checkFactCandidates groups into S1..Sk with sequential promptIds P1..Pn, hides IDs/roles, normalizes via Post-LLM Guard, and maps back to chunkId:factIndex", async () => {
  const seenCalls: ChatMessage[][] = [];
  const mockChat: ChatFn = async (messages) => {
    seenCalls.push(messages);
    // После нейтральной сортировки по chunkId:
    // S1 = CASE_0002 (P1 -> f#0, P2 -> f#1)
    // S2 = CASE_0025 (P3 -> f#0, P4 -> f#2)
    // S3 = KNOW-0004 (P5 -> f#3)
    return {
      text: JSON.stringify({
        results: [
          { id: " p1 ", level: "None" },
          { id: "P2", level: " NONE " },
          { id: " p3 ", level: "FULL" },
          { id: "P4", level: " Partial " },
          { id: "p5", level: "none" },
        ],
      }),
      model: "mock-model",
      fallback: false,
      cost: 0.001,
    };
  };

  const res = await checkFactCandidates("Финальный текст поста.", makeCandidates(), {
    chat: mockChat,
    loadPrompt: async () => "mock fact checker prompt",
  });

  assert.equal(seenCalls.length, 1);
  assert.equal(res.costEntry.attempts, 1);
  // Проверка обратного маппинга через локальные promptId (P1..P5 -> chunkId:factIndex)
  assert.equal(res.verdicts.get(factVerdictKey("CASE_0002", 0)), "none");
  assert.equal(res.verdicts.get(factVerdictKey("CASE_0002", 1)), "none");
  assert.equal(res.verdicts.get(factVerdictKey("CASE_0025", 0)), "full");
  assert.equal(res.verdicts.get(factVerdictKey("CASE_0025", 2)), "partial");
  assert.equal(res.verdicts.get(factVerdictKey("KNOW-0004", 3)), "none");

  const userContent = seenCalls[0][1].content;
  // Проверка слепоты: реальные ID чанков и роли не утекают в user-промпт.
  assert.equal(userContent.includes("CASE_0002"), false);
  assert.equal(userContent.includes("CASE_0025"), false);
  assert.equal(userContent.includes("KNOW-0004"), false);
  assert.equal(userContent.includes("anchor"), false);
  assert.equal(userContent.includes("donor"), false);

  const jsonLine = userContent.split("\n").find((line) => line.startsWith('{"sources":'));
  assert.ok(jsonLine, "user prompt must contain serialized { sources } JSON");
  const payload = JSON.parse(jsonLine) as {
    sources: Array<{
      sourceId: string;
      sourceType: string;
      entityPassport?: string;
      pairs: Array<{ id: string }>;
    }>;
  };

  // Лексикографическая сортировка по chunkId + сквозная последовательная нумерация P1..P5 без разрывов.
  assert.deepEqual(
    payload.sources.map((s) => ({
      sourceId: s.sourceId,
      sourceType: s.sourceType,
      hasPassport: "entityPassport" in s,
      pairIds: s.pairs.map((p) => p.id),
    })),
    [
      { sourceId: "S1", sourceType: "case", hasPassport: true, pairIds: ["P1", "P2"] },
      { sourceId: "S2", sourceType: "case", hasPassport: true, pairIds: ["P3", "P4"] },
      { sourceId: "S3", sourceType: "knowledge", hasPassport: false, pairIds: ["P5"] },
    ],
  );
  assert.deepEqual(
    payload.sources.flatMap((s) => s.pairs.map((p) => p.id)),
    ["P1", "P2", "P3", "P4", "P5"],
  );
  assert.equal(payload.sources[0].entityPassport, "бывший сисадмин; было: 50 000 руб/мес; итог: 500 000 руб/мес");
});

test("checkFactCandidates retries with assistant+user dialog on invalid level or missing id", async () => {
  const seenCalls: ChatMessage[][] = [];
  const responses = [
    JSON.stringify({
      results: [
        { id: "P1", level: "maybe" },
        { id: "P2", level: "none" },
        { id: "P3", level: "none" },
        { id: "P4", level: "none" },
        { id: "P5", level: "none" },
      ],
    }),
    JSON.stringify({
      results: [
        { id: "P1", level: "none" },
        { id: "P2", level: "none" },
        { id: "P3", level: "full" },
      ],
    }),
    JSON.stringify({
      results: [
        { id: "P1", level: "none" },
        { id: "P2", level: "none" },
        { id: "P3", level: "full" },
        { id: "P4", level: "partial" },
        { id: "P5", level: "none" },
      ],
    }),
  ];

  const mockChat: ChatFn = async (messages) => {
    const idx = seenCalls.length;
    seenCalls.push(messages);
    return { text: responses[idx], model: "mock-model", fallback: false, cost: 0.0005 };
  };

  const res = await checkFactCandidates("Пост.", makeCandidates(), {
    chat: mockChat,
    loadPrompt: async () => "mock fact checker prompt",
  });
  assert.equal(seenCalls.length, 3);
  assert.equal(res.costEntry.attempts, 3);

  assert.deepEqual(seenCalls[0].map((m) => m.role), ["system", "user"]);
  assert.deepEqual(seenCalls[1].map((m) => m.role), ["system", "user", "assistant", "user"]);
  assert.equal(seenCalls[1][2].content, responses[0]);
  assert.deepEqual(seenCalls[2].map((m) => m.role), ["system", "user", "assistant", "user"]);
  assert.equal(seenCalls[2][2].content, responses[1]);
  assert.ok(seenCalls[2][3].content.includes("P4"));
  assert.ok(seenCalls[2][3].content.includes("P5"));
});

test("checkFactCandidates retries with clean baseMessages after transport throw on attempt 1", async () => {
  const seenCalls: ChatMessage[][] = [];
  const mockChat: ChatFn = async (messages) => {
    seenCalls.push(messages);
    if (seenCalls.length === 1) {
      throw new Error("network timeout");
    }
    return {
      text: JSON.stringify({
        results: [
          { id: "P1", level: "none" },
          { id: "P2", level: "none" },
          { id: "P3", level: "full" },
          { id: "P4", level: "none" },
          { id: "P5", level: "none" },
        ],
      }),
      model: "mock-model",
      fallback: false,
      cost: 0.0005,
    };
  };

  const res = await checkFactCandidates("Пост.", makeCandidates(), {
    chat: mockChat,
    loadPrompt: async () => "mock fact checker prompt",
  });
  assert.equal(seenCalls.length, 2);
  assert.equal(res.costEntry.attempts, 2);
  assert.deepEqual(seenCalls[0].map((m) => m.role), ["system", "user"]);
  assert.deepEqual(seenCalls[1].map((m) => m.role), ["system", "user"]);
});

test("extractPostFacts retries with assistant+user on validation error, uses clean baseMessages after throw, and warns when truncating > POST_FACTS_MAX", async () => {
  // 1) Ретрай после ошибки валидации -> [system, user, assistant, user] + warning на срезке > 12
  const seenCalls: ChatMessage[][] = [];
  const manyFacts = Array.from({ length: POST_FACTS_MAX + 2 }, (_, i) => `Уникальный факт номер ${i + 1}`);
  const badResponse = JSON.stringify({ facts: ["Только один факт"] });

  const mockChat: ChatFn = async (messages) => {
    seenCalls.push(messages);
    if (seenCalls.length === 1) {
      return { text: badResponse, model: "mock-model", fallback: false, cost: 0.0002 };
    }
    return {
      text: JSON.stringify({ facts: manyFacts }),
      model: "mock-model",
      fallback: false,
      cost: 0.0003,
    };
  };

  const warnings: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  };

  try {
    const res = await extractPostFacts("Длинный текст поста.", {
      chat: mockChat,
      loadPrompt: async () => "mock post facts prompt",
    });
    assert.equal(seenCalls.length, 2);
    assert.deepEqual(seenCalls[1].map((m) => m.role), ["system", "user", "assistant", "user"]);
    assert.equal(seenCalls[1][2].content, badResponse);
    assert.equal(res.facts.length, POST_FACTS_MAX);
    assert.ok(
      warnings.some((w) => w.includes(`извлечено ${POST_FACTS_MAX + 2}`) && w.includes(`обрезано до ${POST_FACTS_MAX}`)),
      `expected truncation warning, got: ${JSON.stringify(warnings)}`,
    );
  } finally {
    console.warn = origWarn;
  }

  // 2) Ретрай после сетевого сбоя -> чистые baseMessages [system, user]
  const throwCalls: ChatMessage[][] = [];
  const validFacts = Array.from({ length: 6 }, (_, i) => `Факт после сбоя ${i + 1}`);
  const mockThrowChat: ChatFn = async (messages) => {
    throwCalls.push(messages);
    if (throwCalls.length === 1) throw new Error("socket hang up");
    return { text: JSON.stringify({ facts: validFacts }), model: "mock-model", fallback: false, cost: 0.0002 };
  };

  const res2 = await extractPostFacts("Текст поста.", {
    chat: mockThrowChat,
    loadPrompt: async () => "mock post facts prompt",
  });
  assert.equal(throwCalls.length, 2);
  assert.deepEqual(throwCalls[1].map((m) => m.role), ["system", "user"]);
  assert.equal(res2.facts.length, 6);
});
