import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeDrafts } from "../steps/judge";
import { resolveWinner, resolveWinner3, runJudgeStep, runJudgeTiebreakerStep } from "../steps/judge/step";
import type { ChatFn } from "../../BodyGeneration/lib/chat-types";
import type { Draft } from "../types/generation-flow.types";
import type { JudgeStepInput, JudgeStepRecord } from "../steps/judge/types";

const makeDraft = (label: Draft["label"], text: string): Draft => ({
  label,
  text,
  temperature: 0.7,
  instruction: `angle-${label}`,
  angleId: `angle-${label}`,
  pillars: ["PROOF"],
  model: "m",
  fallback: false,
});

const left = makeDraft("1", "Первый драфт");
const right = makeDraft("2", "Второй драфт");
const third = makeDraft("3", "Третий драфт");

const baseInput: JudgeStepInput = {
  basePrompt: "base",
  rules: "rules",
  left,
  right,
};

function extractDraftLabels(content: string): string[] {
  return [...content.matchAll(/<draft label="(\d)">/g)].map((m) => m[1]);
}

test("resolveWinner: принимает строго одну цифру left.label или right.label", () => {
  assert.equal(resolveWinner("1", left, right), "1");
  assert.equal(resolveWinner(" 2 ", left, right), "2");
});

test("resolveWinner: отклоняет мусорные строки, сравнения и слова (1 хуже 2, Драфт 1, left, чужая метка)", () => {
  assert.equal(resolveWinner("1 хуже 2", left, right), null);
  assert.equal(resolveWinner("Драфт 1", left, right), null);
  assert.equal(resolveWinner("draft 2", left, right), null);
  assert.equal(resolveWinner("left", left, right), null);
  assert.equal(resolveWinner("right", left, right), null);
  assert.equal(resolveWinner("3", left, right), null);
  assert.equal(resolveWinner("", left, right), null);
});

test("resolveWinner3: принимает только одну цифру из набора 3 меток", () => {
  assert.equal(resolveWinner3("1", ["1", "2", "3"]), "1");
  assert.equal(resolveWinner3(" 3 ", ["1", "2", "3"]), "3");
  assert.equal(resolveWinner3("4", ["1", "2", "3"]), null);
  assert.equal(resolveWinner3("Драфт 2", ["1", "2", "3"]), null);
  assert.equal(resolveWinner3("2 > 1", ["1", "2", "3"]), null);
});

test("runJudgeStep: мусорный winner («1 хуже 2») вызывает retry, валидная цифра проходит", async () => {
  let calls = 0;
  const chat: ChatFn = async () => {
    calls += 1;
    if (calls === 1) {
      return { text: '{"winner":"1 хуже 2","justification":"потому что"}', model: "m", fallback: false, cost: 0.01 };
    }
    return { text: '{"winner":"2","justification":"драфт 2 живее"}', model: "m", fallback: false, cost: 0.02 };
  };

  const rec = await runJudgeStep(1, baseInput, chat);
  assert.equal(calls, 2);
  assert.equal(rec.winnerLabel, "2");
  assert.equal(rec.justification, "драфт 2 живее");
});

test("runJudgeStep: все 3 попытки с невалидным winner → throw", async () => {
  const chat: ChatFn = async () => ({
    text: '{"winner":"Драфт 1","justification":"ок"}',
    model: "m",
    fallback: false,
  });
  await assert.rejects(() => runJudgeStep(1, baseInput, chat), /валидный вердикт/);
});

test("judgeDrafts (без цикла): 3 параллельные уникальные пары, счёт [2,1,0], шаг 4 и tiebreaker-промпт не вызываются", async () => {
  const savedSteps: JudgeStepRecord[] = [];
  let tiebreakerLoaded = false;
  let winnerSaved = "";
  let inFlight = 0;
  let maxInFlight = 0;

  // Всегда выигрывает драфт с меньшей цифрой: 1 > 2, 1 > 3, 2 > 3 → [2, 1, 0].
  const chat: ChatFn = async (messages) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 10));
    const userText = messages.map((m) => m.content).join("\n");
    const labels = extractDraftLabels(userText);
    assert.equal(labels.length, 2);
    const winner = [...labels].sort()[0];
    inFlight -= 1;
    return {
      text: JSON.stringify({ winner, justification: `победил ${winner}` }),
      model: "judge-m",
      fallback: false,
      cost: 0.01,
    };
  };

  const result = await judgeDrafts("post-1", [left, right, third], chat, {
    loadRules: async () => ({ rules: "rules", version: "1" }),
    loadBasePrompt: async () => "base",
    loadTiebreakerPrompt: async () => {
      tiebreakerLoaded = true;
      return "tiebreaker";
    },
    createDraftJudge: async () => "dj-1",
    saveStep: async (_id, s) => {
      savedSteps.push(s);
    },
    setWinner: async (_id, label) => {
      winnerSaved = label;
    },
  });

  assert.equal(maxInFlight, 3, "все 3 попарных вызова должны идти параллельно");
  assert.equal(tiebreakerLoaded, false);
  assert.equal(savedSteps.length, 3);
  assert.equal(result.steps.length, 3);
  assert.deepEqual(
    savedSteps.map((s) => s.step),
    [1, 2, 3],
  );
  // Проверка уникальности неупорядоченных пар и ровно 2 участий каждого драфта.
  const pairKeys = new Set(savedSteps.map((s) => [s.leftLabel, s.rightLabel].sort().join("|")));
  assert.equal(pairKeys.size, 3);
  const appearances = new Map<string, number>();
  for (const s of savedSteps) {
    assert.notEqual(s.leftLabel, s.rightLabel);
    assert.equal(s.thirdLabel ?? null, null);
    appearances.set(s.leftLabel, (appearances.get(s.leftLabel) ?? 0) + 1);
    appearances.set(s.rightLabel, (appearances.get(s.rightLabel) ?? 0) + 1);
  }
  assert.deepEqual([...appearances.values()], [2, 2, 2]);
  assert.equal(result.winner.label, "1");
  assert.equal(winnerSaved, "1");
  assert.ok(Math.abs(result.cost - 0.03) < 1e-12);
  assert.equal(result.attempts, 3);
});

test("judgeDrafts (цикл 1:1:1): вызывает шаг 4 с tiebreaker-промптом без прошлых justification", async () => {
  const savedSteps: JudgeStepRecord[] = [];
  let tiebreakerLoaded = false;
  let tiebreakerSystem = "";
  let tiebreakerUser = "";

  // Цикл Кондорсе: 1 > 2, 2 > 3, 3 > 1.
  const cycleWinner = (a: string, b: string): string => {
    const key = [a, b].sort().join("|");
    if (key === "1|2") return "1";
    if (key === "2|3") return "2";
    return "3"; // 1|3
  };

  const chat: ChatFn = async (messages) => {
    const system = messages[0]?.content ?? "";
    const user = messages[1]?.content ?? "";
    const labels = extractDraftLabels(user);
    if (labels.length === 3) {
      tiebreakerSystem = system;
      tiebreakerUser = user;
      return {
        text: JSON.stringify({ winner: "3", justification: "тай-брейк обоснование" }),
        model: "judge-tb",
        fallback: true,
        cost: 0.05,
      };
    }
    const w = cycleWinner(labels[0], labels[1]);
    return {
      text: JSON.stringify({ winner: w, justification: `СЕКРЕТ_ПРОШЛОГО_ШАГА_${labels.join("_")}` }),
      model: "judge-pair",
      fallback: false,
      cost: 0.01,
    };
  };

  const result = await judgeDrafts("post-cycle", [left, right, third], chat, {
    loadRules: async () => ({ rules: "rules", version: "2" }),
    loadBasePrompt: async () => "base-prompt",
    loadTiebreakerPrompt: async () => {
      tiebreakerLoaded = true;
      return "tiebreaker-prompt";
    },
    createDraftJudge: async () => "dj-cycle",
    saveStep: async (_id, s) => {
      savedSteps.push(s);
    },
    setWinner: async () => {},
  });

  assert.equal(tiebreakerLoaded, true);
  assert.equal(tiebreakerSystem, "tiebreaker-prompt");
  assert.ok(!tiebreakerUser.includes("СЕКРЕТ_ПРОШЛОГО_ШАГА"), "прошлые justification не должны попадать в шаг 4");
  assert.equal(savedSteps.length, 4);
  const step4 = savedSteps[3];
  assert.equal(step4.step, 4);
  assert.ok(step4.thirdLabel);
  assert.deepEqual([step4.leftLabel, step4.rightLabel, step4.thirdLabel].sort(), ["1", "2", "3"]);
  assert.equal(step4.winnerLabel, "3");
  assert.equal(result.winner.label, "3");
  assert.equal(result.model, "judge-tb");
  assert.equal(result.fallback, true);
  assert.ok(Math.abs(result.cost - 0.08) < 1e-12);
  assert.equal(result.attempts, 4);
});

test("runJudgeTiebreakerStep: невалидный winner (вне 1/2/3 или мусор) вызывает retry", async () => {
  let calls = 0;
  const chat: ChatFn = async () => {
    calls += 1;
    if (calls === 1) {
      return { text: '{"winner":"4","justification":"не та метка"}', model: "m", fallback: false, cost: 0.01 };
    }
    if (calls === 2) {
      return { text: '{"winner":"Драфт 2","justification":"со словом"}', model: "m", fallback: false, cost: 0.01 };
    }
    return { text: '{"winner":"2","justification":"финал"}', model: "m", fallback: false, cost: 0.02 };
  };

  const rec = await runJudgeTiebreakerStep(
    { tiebreakerPrompt: "tb", rules: "rules", drafts: [left, right, third] },
    chat,
  );
  assert.equal(calls, 3);
  assert.equal(rec.step, 4);
  assert.equal(rec.winnerLabel, "2");
  assert.equal(rec.attempts, 3);
  assert.ok(Math.abs((rec.cost ?? 0) - 0.04) < 1e-12);
  assert.ok(Math.abs((rec.goodCost ?? 0) - 0.02) < 1e-12);
});
