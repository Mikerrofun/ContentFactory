import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveWinner, runJudgeStep } from "../steps/judge/step";
import type { ChatFn } from "../../BodyGeneration/lib/chat-types";
import type { Draft } from "../types/generation-flow.types";
import type { JudgeStepInput } from "../steps/judge/types";

const makeDraft = (label: Draft["label"], text: string): Draft => ({
  label,
  text,
  temperature: 0.7,
  instruction: "angle",
  angleId: "facts",
  pillars: ["PROOF"],
  model: "m",
  fallback: false,
});

const left = makeDraft("1", "Первый драфт");
const right = makeDraft("2", "Второй драфт");

const baseInput: JudgeStepInput = {
  basePrompt: "base",
  rules: "rules",
  left,
  right,
};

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
