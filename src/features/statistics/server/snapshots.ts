// Снапшоты базы чанков (inventorySnapshot) и ревизий промптов (promptRevisionsSnapshot)
// для хранения в StatsSyncState и быстрой проверки свежести по fingerprint.
import { createHash } from "node:crypto";
import { prisma } from "@/db/prisma";
import { Prisma, type PostType } from "@/generated/prisma/client";
import type { PromptSwitchEvent } from "@/features/prompts/types/prompt-revision.types";
import {
  CHUNK_TYPE_LABELS,
  CHUNK_TYPE_ORDER,
  FRESH_DEPLETION_THRESHOLD,
  PILLAR_ORDER,
  WEEKLY_APPROVED_POSTS,
} from "../config/statistics.config";
import { roundNum, toUtcDateKey } from "../lib/markers";
import type {
  ActivePromptVersionItem,
  ChunkTypeId,
  ChunkTypeInventoryItem,
  InventorySnapshot,
  PillarRunwayItem,
  PromptRevisionEventItem,
  PromptRevisionsSnapshot,
  TopDepletedChunkItem,
} from "../types/statistics.types";

function hashParts(parts: ReadonlyArray<string | number | null | undefined>): string {
  return createHash("sha256")
    .update(parts.map((p) => (p === null || p === undefined ? "" : String(p))).join("|"))
    .digest("hex")
    .slice(0, 16);
}

// 1 лёгкий агрегатный SQL по Chunk для проверки свежести inventorySnapshot.
export async function computeChunksFingerprint(): Promise<string> {
  const rows = await prisma.$queryRaw<
    Array<{
      total: bigint | number;
      use_sum: bigint | number | null;
      depletion_sum: string | number | null;
      max_last_used: Date | null;
      human_finals: bigint | number;
    }>
  >(Prisma.sql`
    SELECT
      COUNT(*) AS total,
      COALESCE(SUM("useCount"), 0) AS use_sum,
      ROUND(COALESCE(SUM(depletion), 0)::numeric, 4) AS depletion_sum,
      MAX("lastUsedAt") AS max_last_used,
      COUNT(*) FILTER (WHERE "isHumanFinal" = true) AS human_finals
    FROM "Chunk"
  `);

  const row = rows[0];
  return hashParts([
    Number(row?.total ?? 0),
    Number(row?.use_sum ?? 0),
    row?.depletion_sum ?? "0",
    row?.max_last_used ? row.max_last_used.toISOString() : "none",
    Number(row?.human_finals ?? 0),
  ]);
}

function normalizeChunkPillars(raw: unknown): Set<PostType> {
  const result = new Set<PostType>();
  const addOne = (v: unknown) => {
    if (typeof v !== "string") return;
    const lower = v.trim().toLowerCase();
    if (lower === "proof" || lower === "method" || lower === "trust" || lower === "human") {
      result.add(lower);
    }
  };
  if (Array.isArray(raw)) {
    for (const item of raw) addOne(item);
  } else {
    addOne(raw);
  }
  return result;
}

export async function buildInventorySnapshot(): Promise<InventorySnapshot> {
  const now = new Date();
  const [byTypeRows, humanFinalRows, availableRows, coreFreshRows, topDepletedRows] = await Promise.all([
    prisma.chunk.groupBy({
      by: ["type"],
      _count: { _all: true },
      _avg: { depletion: true },
    }),
    prisma.chunk.groupBy({
      by: ["type"],
      where: { isHumanFinal: true },
      _count: { _all: true },
    }),
    prisma.chunk.groupBy({
      by: ["type"],
      where: { depletion: { lte: FRESH_DEPLETION_THRESHOLD } },
      _count: { _all: true },
    }),
    prisma.chunk.findMany({
      where: {
        type: { in: ["case", "knowledge"] },
        depletion: { lte: FRESH_DEPLETION_THRESHOLD },
        OR: [{ cooldownUntil: null }, { cooldownUntil: { lte: now } }],
      },
      select: { pillar: true },
    }),
    prisma.chunk.findMany({
      where: { type: { in: ["case", "knowledge"] } },
      orderBy: [{ depletion: "desc" }, { useCount: "desc" }, { id: "asc" }],
      take: 10,
      select: { id: true, type: true, topic: true, useCount: true, depletion: true },
    }),
  ]);

  const byTypeMap = new Map(byTypeRows.map((r) => [r.type, r]));
  const humanMap = new Map(humanFinalRows.map((r) => [r.type, r._count._all]));
  const availMap = new Map(availableRows.map((r) => [r.type, r._count._all]));

  let totalChunks = 0;
  const byType: ChunkTypeInventoryItem[] = CHUNK_TYPE_ORDER.map((type: ChunkTypeId) => {
    const row = byTypeMap.get(type);
    const total = row?._count._all ?? 0;
    totalChunks += total;
    const humanFinal = humanMap.get(type) ?? 0;
    const isBest = type === "best";
    return {
      type,
      label: CHUNK_TYPE_LABELS[type],
      total,
      avgDepletion: roundNum(row?._avg.depletion ?? 0, 4),
      availableCount: availMap.get(type) ?? 0,
      humanFinalCount: isBest ? humanFinal : null,
      baseCount: isBest ? Math.max(0, total - humanFinal) : null,
    };
  });

  const freshByPillar: Record<PostType, number> = { proof: 0, method: 0, trust: 0, human: 0 };
  for (const row of coreFreshRows) {
    for (const pillar of normalizeChunkPillars(row.pillar)) {
      freshByPillar[pillar] += 1;
    }
  }

  // 7 постов в неделю распределяются по 4 пилларам (~1.75 поста на пиллар в неделю).
  const weeklyPerPillar = WEEKLY_APPROVED_POSTS / PILLAR_ORDER.length;
  const runway: PillarRunwayItem[] = PILLAR_ORDER.map((pillar) => {
    const freshCount = freshByPillar[pillar];
    return {
      pillar,
      freshCount,
      runwayWeeks: roundNum(freshCount / weeklyPerPillar, 1),
    };
  });

  const minRunwayWeeks = runway.reduce((min, r) => Math.min(min, r.runwayWeeks), Infinity);

  const topDepleted: TopDepletedChunkItem[] = topDepletedRows.map((c) => ({
    id: c.id,
    type: c.type as ChunkTypeId,
    topic: c.topic?.trim() || c.id,
    useCount: c.useCount,
    depletion: roundNum(c.depletion, 3),
    depletionPct: Math.min(100, Math.max(0, Math.round(c.depletion * 100))),
  }));

  return {
    capturedAt: now.toISOString(),
    totalChunks,
    byType,
    runway,
    minRunwayWeeks: Number.isFinite(minRunwayWeeks) ? minRunwayWeeks : 0,
    topDepleted,
  };
}

// 1 лёгкий запрос по PromptRevision + активным указателям в PromptGenerationsFiles / ValidationFiles.
export async function computeRevisionsFingerprint(): Promise<string> {
  const [revRows, genActive, valActive] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        cnt: bigint | number;
        max_created: Date | null;
        switch_total: bigint | number | null;
      }>
    >(Prisma.sql`
      SELECT
        COUNT(*) AS cnt,
        MAX("createdAt") AS max_created,
        COALESCE(SUM(CASE WHEN jsonb_typeof("switchEvents") = 'array' THEN jsonb_array_length("switchEvents") ELSE 0 END), 0) AS switch_total
      FROM "PromptRevision"
    `),
    prisma.promptGenerationsFiles.findMany({
      select: { name: true, fileVersion: true, activeRevisionId: true },
      orderBy: { name: "asc" },
    }),
    prisma.validationFiles.findMany({
      select: { name: true, fileVersion: true, activeRevisionId: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const rev = revRows[0];
  const activeSignature = [
    ...genActive.map((f) => `g:${f.name}:${f.fileVersion}:${f.activeRevisionId ?? ""}`),
    ...valActive.map((f) => `v:${f.name}:${f.fileVersion}:${f.activeRevisionId ?? ""}`),
  ].join(",");

  return hashParts([
    Number(rev?.cnt ?? 0),
    rev?.max_created ? rev.max_created.toISOString() : "none",
    Number(rev?.switch_total ?? 0),
    activeSignature,
  ]);
}

function parseSwitchEvents(raw: unknown): PromptSwitchEvent[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
    .map((item) => ({
      action:
        item.action === "rolled_back" ||
        item.action === "activated_via_rollback" ||
        item.action === "restored"
          ? item.action
          : ("restored" as const),
      fromVersion: typeof item.fromVersion === "number" ? item.fromVersion : undefined,
      toVersion: typeof item.toVersion === "number" ? item.toVersion : undefined,
      reason: typeof item.reason === "string" ? item.reason : undefined,
      at: typeof item.at === "string" ? item.at : "",
    }));
}

export async function buildPromptRevisionsSnapshot(): Promise<PromptRevisionsSnapshot> {
  const [revisions, genFiles, valFiles] = await Promise.all([
    prisma.promptRevision.findMany({
      orderBy: { createdAt: "desc" },
      // Тексты промптов и diffFromPrev не кладутся в снапшот — подгружаются точечно в /prompt-compare.
      select: {
        id: true,
        registry: true,
        name: true,
        version: true,
        baseVersion: true,
        changeSource: true,
        comment: true,
        switchEvents: true,
        createdAt: true,
      },
    }),
    prisma.promptGenerationsFiles.findMany({
      orderBy: { name: "asc" },
      select: { name: true, fileVersion: true },
    }),
    prisma.validationFiles.findMany({
      orderBy: { name: "asc" },
      select: { name: true, fileVersion: true },
    }),
  ]);

  const events: PromptRevisionEventItem[] = revisions.map((r) => ({
    id: r.id,
    registry: r.registry === "validation" ? "validation" : "generation",
    name: r.name,
    version: r.version,
    baseVersion: r.baseVersion,
    changeSource: r.changeSource,
    comment: r.comment,
    createdAt: r.createdAt.toISOString(),
    dateKey: toUtcDateKey(r.createdAt),
    switchEvents: parseSwitchEvents(r.switchEvents),
  }));

  const activeVersions: ActivePromptVersionItem[] = [
    ...genFiles.map((f) => ({ registry: "generation" as const, name: f.name, version: f.fileVersion })),
    ...valFiles.map((f) => ({ registry: "validation" as const, name: f.name, version: f.fileVersion })),
  ];

  return {
    capturedAt: new Date().toISOString(),
    events,
    activeVersions,
  };
}
