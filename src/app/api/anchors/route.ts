// GET /api/anchors — якоря (case/knowledge) из Chunk, сгруппированы/отсортированы по пиллару.
// Без text (метаданные). У knowledge pillar — массив (1–3), поэтому якорь попадает в каждую группу.
import { prisma } from "@/db/prisma";
import { requireDevSession } from "@/shared/lib/auth/server";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";

const PILLARS: Pillar[] = ["PROOF", "METHOD", "TRUST", "HUMAN"];

interface AnchorRow {
  id: string;
  type: string;
  topic: string | null;
  pillar: unknown;
  depletion: number;
}

export interface AnchorMeta {
  id: string;
  type: string;
  topic: string | null;
  pillars: string[];
  depletion: number;
}

function parsePillars(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === "string" && PILLARS.includes(v as Pillar));
}

export async function GET() {
  const denied = await requireDevSession();
  if (denied) return denied;
  try {
    const rows = await prisma.chunk.findMany({
      where: { type: { in: ["case", "knowledge"] } },
      select: { id: true, type: true, topic: true, pillar: true, depletion: true },
      orderBy: { id: "asc" },
    });

    const grouped: Record<Pillar, AnchorMeta[]> = { PROOF: [], METHOD: [], TRUST: [], HUMAN: [] };
    for (const r of rows as AnchorRow[]) {
      const meta: AnchorMeta = { id: r.id, type: r.type, topic: r.topic, pillars: parsePillars(r.pillar), depletion: r.depletion };
      for (const p of meta.pillars) grouped[p as Pillar].push(meta);
    }
    // Сортировка внутри группы: свежие (меньше depletion) выше, затем по id.
    for (const p of PILLARS) grouped[p].sort((a, b) => a.depletion - b.depletion || a.id.localeCompare(b.id));

    return Response.json({ pillars: grouped });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
