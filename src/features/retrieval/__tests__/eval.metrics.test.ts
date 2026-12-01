import { test } from "node:test";
import assert from "node:assert/strict";
import { composite, toMetrics } from "../eval/metrics";

test("composite = среднее 4 шкал (без весов)", () => {
  assert.equal(composite({ coherence: 3, coverage: 2, legibility: 1, noise: 0 }), 1.5);
  assert.equal(composite({ coherence: 3, coverage: 3, legibility: 3, noise: 3 }), 3);
});

test("toMetrics добавляет composite к исходным шкалам", () => {
  const m = toMetrics({ coherence: 2, coverage: 2, legibility: 2, noise: 2 });
  assert.equal(m.composite, 2);
  assert.equal(m.coherence, 2);
  assert.equal(m.noise, 2);
});