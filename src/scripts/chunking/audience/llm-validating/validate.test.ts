import { test } from "node:test";
import assert from "node:assert/strict";
import { validateAudienceAnswer } from "./validate";

test("validateAudienceAnswer: валидный emotion + fearType", () => {
  const res = validateAudienceAnswer({ emotion: "страх", fearType: 3 });
  assert.equal(res.ok, true);
  if (res.ok) assert.deepEqual(res.value, { emotion: "страх", fearType: 3 });
});

test("validateAudienceAnswer: fearType null валиден", () => {
  const res = validateAudienceAnswer({ emotion: "возражение", fearType: null });
  assert.equal(res.ok, true);
  if (res.ok) assert.deepEqual(res.value, { emotion: "возражение", fearType: null });
});

test("validateAudienceAnswer: emotion вне списка — ошибка", () => {
  const res = validateAudienceAnswer({ emotion: "радость", fearType: 1 });
  assert.equal(res.ok, false);
});

test("validateAudienceAnswer: fearType вне 1..7 — ошибка", () => {
  const res = validateAudienceAnswer({ emotion: "страх", fearType: 8 });
  assert.equal(res.ok, false);
});

test("validateAudienceAnswer: fearType не целое — ошибка", () => {
  const res = validateAudienceAnswer({ emotion: "страх", fearType: 1.5 });
  assert.equal(res.ok, false);
});

test("validateAudienceAnswer: не объект — ошибка", () => {
  const res = validateAudienceAnswer("страх");
  assert.equal(res.ok, false);
});