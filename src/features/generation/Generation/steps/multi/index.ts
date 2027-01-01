// G3. multi-gen ×3: три независимых вызова (t + угол из БД Draft_Angles по пиллару и seed от run).
// Три запроса идут ПАРАЛЛЕЛЬНО (Promise.all) с сохранением порядка label 1/2/3.
import { getGenerationFile } from "@/shared/lib/prompt-cache";
import { parseDraftAngles, type DraftAngle } from "@/features/prompts";
import { DRAFT_ANGLES_FILE, DRAFT_SLOTS } from "../../config/generation.config";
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

function shuffleWith<T>(arr: readonly T[], rand: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function loadDraftAngles(): Promise<DraftAngle[]> {
  const row = await getGenerationFile(DRAFT_ANGLES_FILE);
  if (!row) throw new Error(`Промпт-файл ${DRAFT_ANGLES_FILE} не найден в БД (PromptGenerationsFiles)`);
  return parseDraftAngles(row.text);
}

// Выбирает 3 угла, содержащих пиллар run (по seed, без повторов), детерминированно.
function pickAngles(
  allAngles: readonly DraftAngle[],
  pillar: Pillar,
  rand: () => number,
  count: number,
): readonly DraftAngle[] {
  const forPillar = shuffleWith(
    allAngles.filter((a) => (a.pillars as readonly string[]).includes(pillar)),
    rand,
  );
  const rest = shuffleWith(
    allAngles.filter((a) => !(a.pillars as readonly string[]).includes(pillar)),
    rand,
  );
  return [...forPillar, ...rest].slice(0, count);
}

// Легенда «пиллар → углы» для шапки Drafts/Judge (G3/G4).
export function buildDraftLegend(allAngles: readonly DraftAngle[]): Record<string, string[]> {
  const pillars = ["PROOF", "METHOD", "TRUST", "HUMAN"] as const;
  const legend: Record<string, string[]> = {};
  for (const p of pillars) {
    legend[p] = allAngles.filter((a) => (a.pillars as readonly string[]).includes(p)).map((a) => a.id);
  }
  return legend;
}

export async function generateDrafts(
  cleanPrompt: string,
  chatTemp: ChatTempFn,
  pillar: Pillar,
  seed: string = "default",
  anglesPool?: readonly DraftAngle[],
): Promise<Draft[]> {
  const allAngles = anglesPool ?? (await loadDraftAngles());
  const rand = seededRandom(seed);
  // Ротация треугольника modelSlot × temperature × angle: внутри одного прогона
  // все три значения каждого измерения уникальны, а метка Draft.label остаётся 1/2/3.
  const angles = shuffleWith(pickAngles(allAngles, pillar, rand, DRAFT_SLOTS.length), rand);
  const temperatures = shuffleWith(DRAFT_SLOTS.map((s) => s.temperature), rand);
  const modelSlots = shuffleWith(DRAFT_SLOTS.map((s) => s.label), rand);

  return Promise.all(
    DRAFT_SLOTS.map(async (slot, i) => {
      const angle = angles[i];
      const temperature = temperatures[i];
      const modelSlotLabel = modelSlots[i];
      const llm = await chatTemp(messages(cleanPrompt, angle.instruction), temperature, modelSlotLabel);
      return {
        label: slot.label,
        text: llm.text.trim(),
        temperature,
        instruction: angle.instruction,
        angleId: angle.id,
        pillars: [...angle.pillars],
        model: llm.model,
        fallback: llm.fallback,
      } satisfies Draft;
    }),
  );
}
