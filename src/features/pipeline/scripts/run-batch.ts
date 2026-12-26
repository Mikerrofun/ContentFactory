// Пакетный прогон пайплайна: N случайных case + M случайных knowledge → runPipeline по каждому.
// Запуск: npx tsx src/features/pipeline/scripts/run-batch.ts [--case 7] [--knowledge 3]
import "dotenv/config";
import { prisma } from "@/db/prisma";
import { runWithPromptCache } from "@/shared/lib/prompt-cache";
import { runWithModelProfile, type ModelProfile } from "@/shared/lib/llm/model-profile-context";
import { isModelProfile } from "@/config/model-profiles";
import { runPipeline, type RunSource } from "../index";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";

const PILLARS: Pillar[] = ["PROOF", "METHOD", "TRUST", "HUMAN"];

function readFlag(argv: string[], name: string, def: number): number {
  const hit = argv.find((a) => a.startsWith(`${name}=`));
  const value = Number(hit ? hit.slice(name.length + 1) : def);
  return Number.isFinite(value) && value >= 0 ? value : def;
}

interface AnchorRow {
  id: string;
  pillar: unknown;
}

async function pickRandom(type: "case" | "knowledge", count: number): Promise<AnchorRow[]> {
  if (count === 0) return [];
  return prisma.$queryRaw<AnchorRow[]>`SELECT id, pillar FROM "Chunk" WHERE type::text = ${type} ORDER BY random() LIMIT ${count}`;
}

// pillar у чанка — jsonb-массив (["PROOF"]); берём первый валидный, иначе PROOF.
function pickPillar(raw: unknown): Pillar {
  if (Array.isArray(raw)) {
    const hit = raw.find((v): v is Pillar => typeof v === "string" && PILLARS.includes(v as Pillar));
    if (hit) return hit;
  }
  return "PROOF";
}

function readStringFlag(argv: string[], name: string): string | undefined {
  const hit = argv.find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : undefined;
}

async function main() {
  const argv = process.argv.slice(2);
  const caseCount = readFlag(argv, "--case", 7);
  const knowCount = readFlag(argv, "--knowledge", 3);
  const rawSource = readStringFlag(argv, "--source");
  const source: RunSource =
    rawSource === "cron" || rawSource === "calibration" || rawSource === "dev" ? rawSource : "dev";
  const rawProfile = readStringFlag(argv, "--profile");
  const profile: ModelProfile = isModelProfile(rawProfile) ? rawProfile : "base";

  const targets = [
    ...(await pickRandom("case", caseCount)).map((r) => ({ ...r, chunkType: "case" as const })),
    ...(await pickRandom("knowledge", knowCount)).map((r) => ({ ...r, chunkType: "knowledge" as const })),
  ];

  console.log(`[batch] план: case=${caseCount} knowledge=${knowCount} source=${source} profile=${profile} → всего ${targets.length}`);
  console.log(targets.map((t, i) => `  ${i + 1}. ${t.chunkType} ${t.id}`).join("\n"));

  const results: Array<{ i: number; anchorId: string; pillar: Pillar; ok: boolean; title?: string; error?: string }> = [];

  await runWithModelProfile(profile, () =>
    runWithPromptCache(async () => {
      for (const [i, t] of targets.entries()) {
        const pillar = pickPillar(t.pillar);
        try {
          const out = await runPipeline(pillar, { source, modelProfile: profile }, t.id);
          results.push({ i: i + 1, anchorId: t.id, pillar, ok: true, title: out.result.title });
          console.log(`[batch] ${i + 1}/${targets.length} OK ${t.chunkType} ${t.id} pillar=${pillar} title="${out.result.title}"`);
        } catch (e) {
          results.push({ i: i + 1, anchorId: t.id, pillar, ok: false, error: (e as Error).message });
          console.error(`[batch] ${i + 1}/${targets.length} FAIL ${t.chunkType} ${t.id} pillar=${pillar}: ${(e as Error).message}`);
        }
      }
    }),
  );

  const ok = results.filter((r) => r.ok).length;
  console.log(`[batch] итого: ${ok}/${results.length} успешно`);
  console.log(JSON.stringify(results, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());