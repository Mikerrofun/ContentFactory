// G3. multi-gen ×3: три независимых вызова (t + угол из пула по пиллару и seed от run).
// Прошлые драфты не передаём. Угол (instruction) выбирается из DRAFT_ANGLES: сначала фильтр
// по пиллару run (восприимчивость к типу поста), затем детерминированный шафл по seed
// (generatedPostId) — разные заходы попадаются чаще, ни один слот не «заточен» под судью.
// Каждый вызов — cleanPrompt + инструкция угла; withRetry внутри chatTemp (chatWithFallback).
// Три запроса идут ПАРАЛЛЕЛЬНО (Promise.all) — латентность шага падает примерно втрое.
// Порядок результата сохраняется (label 1/2/3) — Promise.all не меняет порядок.
import { withRetry } from "@/shared/lib/net/with-retry";
import { DRAFT_ANGLES, DRAFT_SLOTS } from "../../config/generation.config";
import type { Pillar } from "../../../BodyGeneration/types/generation.types";
import type { ChatMessage } from "../../../BodyGeneration/lib/chat-types";
import type { ChatTempFn, Draft } from "./types";

function messages(cleanPrompt: string, instruction: string): ChatMessage[] {
  return [
    { role: "system", content: cleanPrompt },
    { role: "user", content: instruction },
  ];
}

// Детерминированный псевдо-рандом (mulberry32) из строкового seed — стабильно для одного run,
// но различается между run. Нужно, чтобы ротация углов была воспроизводимой (аудит).
function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i += 1) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Выбирает 3 угла, содержащих пиллар run (по seed, без повторов), детерминированно.
// Если по пиллару нашлось <3 углов (не должно при сбалансированном пуле) — добираем из остальных.
function pickAngles(pillar: Pillar, seed: string, count: number): readonly { id: string; pillars: readonly string[]; instruction: string }[] {
  const rand = seededRandom(seed);
  const shuffle = <T>(arr: readonly T[]): T[] => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  const forPillar = shuffle(DRAFT_ANGLES.filter((a) => (a.pillars as readonly string[]).includes(pillar)));
  const rest = shuffle(DRAFT_ANGLES.filter((a) => !(a.pillars as readonly string[]).includes(pillar)));
  return [...forPillar, ...rest].slice(0, count);
}

// Легенда «пиллар → углы» для шапки Drafts/Judge (G3/G4).
export function buildDraftLegend(): Record<string, string[]> {
  const pillars = ["PROOF", "METHOD", "TRUST", "HUMAN"] as const;
  const legend: Record<string, string[]> = {};
  for (const p of pillars) {
    legend[p] = DRAFT_ANGLES.filter((a) => (a.pillars as readonly string[]).includes(p)).map((a) => a.id);
  }
  return legend;
}

export async function generateDrafts(
  cleanPrompt: string,
  chatTemp: ChatTempFn,
  pillar: Pillar,
  seed: string = "default",
): Promise<Draft[]> {
  const angles = pickAngles(pillar, seed, DRAFT_SLOTS.length);

  return Promise.all(
    DRAFT_SLOTS.map(async (slot, i) => {
      const angle = angles[i];
      const llm = await withRetry(() => chatTemp(messages(cleanPrompt, angle.instruction), slot.temperature));
      return {
        label: slot.label,
        text: llm.text.trim(),
        temperature: slot.temperature,
        instruction: angle.instruction,
        angleId: angle.id,
        pillars: [...angle.pillars],
        model: llm.model,
        fallback: llm.fallback,
      } satisfies Draft;
    }),
  );
}