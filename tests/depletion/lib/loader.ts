import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { prisma } from "@/db/prisma";
import { Prisma } from "@/generated/prisma/client";
import { buildCaseEntityPassport } from "@/features/depletion/lib/math";
import type {
  CoreChunkForDepletion,
  DepletionChunkRole,
  SpiceChunkForDepletion,
} from "@/features/depletion/types/depletion.types";
import type { ContextChunk } from "@/features/retrieval/types/retrieval.types";
import { parseFactEmbeddings, parseVector, strArray } from "@/shared/lib/parse";
import { DEFAULT_DATASET_PATH, DEFAULT_OUTPUT_JSON_PATH } from "../config";
import type {
  BundleLoadDiagnostics,
  CalibrationCliOptions,
  CalibrationDataset,
  CalibrationSample,
} from "../types";

interface ChunkDbRow {
  id: string;
  type: string;
  text: string | null;
  facts: unknown;
  factEmbeddings: unknown;
  chunkEmbeddingText: string | null;
  bundleHits: number;
  depletion: number;
}

export function parseCliArgs(argv: readonly string[]): CalibrationCliOptions {
  let sampleIds: string[] | null = null;
  let limit: number | null = null;
  let checkTruncated = false;
  let saveJsonPath: string | null = null;
  let datasetPath = DEFAULT_DATASET_PATH;

  for (const arg of argv) {
    if (arg.startsWith("--sample=")) {
      const raw = arg.slice("--sample=".length).trim();
      const parts = raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length > 0) sampleIds = parts;
    } else if (arg.startsWith("--limit=")) {
      const n = Number(arg.slice("--limit=".length).trim());
      if (!Number.isInteger(n) || n <= 0) {
        throw new Error(`Некорректное значение --limit: ${arg}`);
      }
      limit = n;
    } else if (arg === "--check-truncated") {
      checkTruncated = true;
    } else if (arg === "--save-json") {
      saveJsonPath = DEFAULT_OUTPUT_JSON_PATH;
    } else if (arg.startsWith("--save-json=")) {
      const p = arg.slice("--save-json=".length).trim();
      saveJsonPath = p || DEFAULT_OUTPUT_JSON_PATH;
    } else if (arg.startsWith("--dataset=")) {
      const p = arg.slice("--dataset=".length).trim();
      if (p) datasetPath = p;
    } else {
      throw new Error(`Неизвестный CLI-аргумент: ${arg}`);
    }
  }

  return {
    sampleIds,
    limit,
    checkTruncated,
    saveJsonPath,
    datasetPath,
  };
}

export async function loadCalibrationDataset(datasetPath: string): Promise<CalibrationDataset> {
  const absPath = resolve(process.cwd(), datasetPath);
  const raw = await readFile(absPath, "utf8");
  const parsed = JSON.parse(raw) as CalibrationDataset;
  if (!parsed || !Array.isArray(parsed.samples)) {
    throw new Error(`Датасет ${datasetPath} не содержит массив samples`);
  }
  for (const s of parsed.samples) {
    if (!s.sampleId || !s.finalBody?.trim() || !Array.isArray(s.bundleChunks)) {
      throw new Error(`Некорректная запись сэмпла в ${datasetPath}: ${s?.sampleId ?? "unknown"}`);
    }
  }
  return parsed;
}

export function filterSamples(
  dataset: CalibrationDataset,
  opts: CalibrationCliOptions,
): CalibrationSample[] {
  let samples = dataset.samples;
  if (opts.sampleIds && opts.sampleIds.length > 0) {
    const wanted = new Set(opts.sampleIds);
    samples = samples.filter((s) => wanted.has(s.sampleId));
    const found = new Set(samples.map((s) => s.sampleId));
    const missing = opts.sampleIds.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw new Error(`Сэмплы не найдены в датасете: ${missing.join(", ")}`);
    }
  }
  if (opts.limit !== null) {
    samples = samples.slice(0, opts.limit);
  }
  if (samples.length === 0) {
    throw new Error("После фильтрации не осталось ни одного сэмпла для прогона");
  }
  return samples;
}

function pickRolePriority(role: DepletionChunkRole): number {
  if (role === "anchor") return 0;
  if (role === "donor") return 1;
  return 2;
}

export function extractUniqueBundleRoles(
  bundleChunks: readonly ContextChunk[],
): Map<string, DepletionChunkRole> {
  const roleById = new Map<string, DepletionChunkRole>();
  for (const ch of bundleChunks) {
    if (!ch.id) continue;
    const mapped: DepletionChunkRole =
      ch.role === "anchor" ? "anchor" : ch.role === "donor" ? "donor" : "spice";
    const existing = roleById.get(ch.id);
    if (!existing || pickRolePriority(mapped) < pickRolePriority(existing)) {
      roleById.set(ch.id, mapped);
    }
  }
  return roleById;
}

// Строго read-only SELECT из "Chunk": никаких записей в БД, чтобы изолировать калибровку от прода.
export async function loadBundleChunksReadOnly(bundleChunks: readonly ContextChunk[]): Promise<{
  coreChunks: CoreChunkForDepletion[];
  spiceChunks: SpiceChunkForDepletion[];
  diagnostics: BundleLoadDiagnostics;
}> {
  const roleById = extractUniqueBundleRoles(bundleChunks);
  const orderedIds = [...roleById.keys()];

  const diagnostics: BundleLoadDiagnostics = {
    missingIds: [],
    coreWithoutFacts: [],
    coreWithoutFactEmbeddings: [],
    coreWithoutChunkEmbedding: [],
    ignoredIds: [],
  };

  if (orderedIds.length === 0) {
    return { coreChunks: [], spiceChunks: [], diagnostics };
  }

  const rows = await prisma.$queryRaw<ChunkDbRow[]>`
    SELECT id,
           type::text AS type,
           CASE WHEN type = 'case' THEN text ELSE NULL END AS text,
           facts,
           "factEmbeddings"::text AS "factEmbeddings",
           "chunkEmbedding"::text AS "chunkEmbeddingText",
           "bundleHits",
           depletion
    FROM "Chunk"
    WHERE id IN (${Prisma.join(orderedIds)})
  `;

  const rowById = new Map(rows.map((r) => [r.id, r]));
  const coreChunks: CoreChunkForDepletion[] = [];
  const spiceChunks: SpiceChunkForDepletion[] = [];

  for (const id of orderedIds) {
    const row = rowById.get(id);
    if (!row) {
      diagnostics.missingIds.push(id);
      continue;
    }

    // Реальный тип чанка всегда читается из БД ("Chunk".type), т.к. в bundleChunks у якоря записано type="anchor".
    if (row.type === "case" || row.type === "knowledge") {
      const bundleRole = roleById.get(row.id);
      const facts = strArray(row.facts) ?? [];
      const factEmbeddings = parseFactEmbeddings(row.factEmbeddings);
      const chunkEmbedding = parseVector(row.chunkEmbeddingText);

      if (facts.length === 0) diagnostics.coreWithoutFacts.push(row.id);
      if (!factEmbeddings || factEmbeddings.length < facts.length) {
        diagnostics.coreWithoutFactEmbeddings.push(row.id);
      }
      if (!chunkEmbedding || chunkEmbedding.length === 0) {
        diagnostics.coreWithoutChunkEmbedding.push(row.id);
      }

      coreChunks.push({
        id: row.id,
        type: row.type,
        role: bundleRole === "anchor" ? "anchor" : "donor",
        facts,
        factEmbeddings,
        chunkEmbedding,
        bundleHits: row.bundleHits,
        depletion: row.depletion,
        entityPassport: row.type === "case" ? buildCaseEntityPassport(row.text, facts) : null,
      });
    } else if (row.type === "fact" || row.type === "swipe") {
      spiceChunks.push({
        id: row.id,
        type: row.type,
        role: "spice",
      });
    } else {
      diagnostics.ignoredIds.push(row.id);
    }
  }

  return { coreChunks, spiceChunks, diagnostics };
}
