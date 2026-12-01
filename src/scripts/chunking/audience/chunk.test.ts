import { test } from "node:test";
import assert from "node:assert/strict";
import { groupPhrases } from "./chunk";
import { PHRASES_PER_CHUNK } from "./config";
import type { RawPhrase } from "./types";

const p = (text: string, emotion: RawPhrase["emotion"]): RawPhrase => ({ text, emotion });

test("groupPhrases: 3 фразы/чанк внутри одной секции", () => {
  const phrases = [p("a", "страх"), p("b", "страх"), p("c", "страх"), p("d", "страх")];
  const groups = groupPhrases(phrases);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0], { phrases: ["a", "b", "c"], emotion: "страх" });
  assert.deepEqual(groups[1], { phrases: ["d"], emotion: "страх" });
});

test("groupPhrases: последняя группа 1–2 фразы", () => {
  const phrases = [p("a", "страх"), p("b", "страх"), p("c", "страх"), p("d", "страх"), p("e", "страх")];
  const groups = groupPhrases(phrases);
  assert.equal(groups.length, 2);
  assert.equal(groups[1].phrases.length, 2);
});

test("groupPhrases: границы секций не склеиваются", () => {
  const phrases = [p("a", "страх"), p("b", "страх"), p("c", "возражение"), p("d", "возражение")];
  const groups = groupPhrases(phrases);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0], { phrases: ["a", "b"], emotion: "страх" });
  assert.deepEqual(groups[1], { phrases: ["c", "d"], emotion: "возражение" });
});

test("groupPhrases: ровно PHRASES_PER_CHUNK фраз → 1 группа", () => {
  const phrases = [p("a", "страх"), p("b", "страх"), p("c", "страх")];
  const groups = groupPhrases(phrases);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].phrases.length, PHRASES_PER_CHUNK);
});

test("groupPhrases: пустой ввод → пустой вывод", () => {
  assert.deepEqual(groupPhrases([]), []);
});