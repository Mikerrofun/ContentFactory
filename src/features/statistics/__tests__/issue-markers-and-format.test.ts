import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_TELLS_MARKERS,
  describeIssueCode,
  STRUCTURE_MARKERS,
} from "../config/issue-markers";
import { formatCents, formatUsd } from "@/features/studio/lib/format";

test("describeIssueCode returns complete Russian titles for M01..M22, C01..C08 and checker:severity", () => {
  assert.equal(Object.keys(AI_TELLS_MARKERS).length, 22);
  assert.equal(Object.keys(STRUCTURE_MARKERS).length, 8);

  const m04 = describeIssueCode("M04");
  assert.equal(m04.code, "M04");
  assert.equal(m04.category, "ai_tells");
  assert.equal(m04.checkerLabel, "AI-маркеры");
  assert.match(m04.title, /Постановочный разгон/i);

  const c02 = describeIssueCode("C02");
  assert.equal(c02.code, "C02");
  assert.equal(c02.category, "structure");
  assert.equal(c02.checkerLabel, "Структура");
  assert.match(c02.title, /Потеря смысловой опоры/i);

  const grMed = describeIssueCode("groundedness:medium");
  assert.equal(grMed.category, "groundedness");
  assert.equal(grMed.checkerLabel, "Фактология");
  assert.equal(grMed.severityLabel, "существенно");
  assert.match(grMed.title, /Неподтверждённый факт/i);
});

test("formatUsd and formatCents format small and large amounts cleanly without 0,000 $", () => {
  assert.equal(formatUsd(0), "$0.00");
  assert.equal(formatUsd(0.0004), "$0.0004");
  assert.equal(formatUsd(0.0004, 2), "$0.0004");
  assert.equal(formatUsd(0.013), "$0.013");
  assert.equal(formatUsd(0.17), "$0.17");
  assert.equal(formatUsd(12.45), "$12.45");
  assert.ok(!formatUsd(0.0004).includes(","));
  assert.ok(!formatUsd(0.0004).endsWith("$"));

  assert.equal(formatCents(0), "0¢");
  assert.equal(formatCents(0.0004), "0.04¢");
  assert.equal(formatCents(0.013), "1.3¢");
  assert.equal(formatCents(0.17), "17.0¢");
  assert.equal(formatCents(12.45), "1245¢");
});
