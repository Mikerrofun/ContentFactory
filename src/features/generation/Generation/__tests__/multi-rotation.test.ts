import { test } from "node:test";
import assert from "node:assert/strict";
import { generateDrafts } from "../steps/multi";
import type { DraftAngle } from "@/features/prompts";
import type { ChatTempFn } from "../steps/multi/types";

const anglesPool: DraftAngle[] = [
  { id: "a1", pillars: ["PROOF"], instruction: "Угол 1" },
  { id: "a2", pillars: ["PROOF"], instruction: "Угол 2" },
  { id: "a3", pillars: ["PROOF"], instruction: "Угол 3" },
];

test("generateDrafts: уникальные температуры [0.7, 0.85, 1.0], углы и слоты, метки 1/2/3", async () => {
  const signatures = new Set<string>();

  for (let i = 0; i < 20; i += 1) {
    const slotLabels: string[] = [];
    const chatTemp: ChatTempFn = async (_messages, temperature, slotLabel) => {
      if (slotLabel) slotLabels.push(slotLabel);
      return {
        text: `draft-${slotLabel}-${temperature}`,
        model: `model-${slotLabel}`,
        fallback: false,
      };
    };

    const drafts = await generateDrafts("clean", chatTemp, "PROOF", `seed-${i}`, anglesPool);
    assert.deepEqual(
      drafts.map((d) => d.label),
      ["1", "2", "3"],
    );
    assert.deepEqual(
      drafts.map((d) => d.temperature).sort((a, b) => a - b),
      [0.7, 0.85, 1.0],
    );
    assert.equal(new Set(drafts.map((d) => d.angleId)).size, 3);
    assert.deepEqual([...slotLabels].sort(), ["1", "2", "3"]);

    signatures.add(drafts.map((d) => `${d.model}:${d.temperature}:${d.angleId}`).join("|"));
  }

  assert.ok(signatures.size > 1, "разные seed должны давать разные комбинации ротации");
});
