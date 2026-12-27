// Ленивый run-scoped кэш промптов и правил на AsyncLocalStorage (по паттерну model-profile-context.ts).
// - Внутри runWithPromptCache() каждая таблица (PromptGenerationsFiles / ValidationFiles) грузится
//   ровно одним findMany при первом обращении; в кэше хранится Promise, поэтому параллельные вызовы
//   не дублируют запросы. При ошибке загрузки ячейка сбрасывается, чтобы повторный вызов прошёл заново.
// - Вне контекста функции обращаются к БД напрямую (точечные findUnique / findMany).
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { prisma } from "../../db/prisma";
import type { MarkerRule } from "../../scripts/chunking/lib/markers/regex-markers";

export interface CachedPromptFile {
  name: string;
  text: string;
  fileVersion: string;
}

export interface PromptSnapshot {
  generation: Record<string, number>;
  validation: Record<string, number>;
}

function sortRecordKeys(record: Record<string, number>): Record<string, number> {
  const sorted: Record<string, number> = {};
  for (const key of Object.keys(record).sort()) {
    sorted[key] = record[key];
  }
  return sorted;
}

// Детерминированный 12-символьный SHA-256 хэш конфигурации промптов (не зависит от порядка ключей).
export function computePromptConfigHash(snapshot: PromptSnapshot): string {
  const canonical = JSON.stringify({
    generation: sortRecordKeys(snapshot.generation),
    validation: sortRecordKeys(snapshot.validation),
  });
  return createHash("sha256").update(canonical).digest("hex").slice(0, 12);
}

export interface PromptCacheFetcher {
  fetchAllGenerationFiles: () => Promise<CachedPromptFile[]>;
  fetchGenerationFile: (name: string) => Promise<CachedPromptFile | null>;
  fetchGenerationFilesByNames: (names: string[]) => Promise<CachedPromptFile[]>;
  fetchAllValidationFiles: () => Promise<CachedPromptFile[]>;
  fetchValidationFile: (name: string) => Promise<CachedPromptFile | null>;
}

interface PromptCacheStore {
  generationFilesPromise?: Promise<Map<string, CachedPromptFile>>;
  validationFilesPromise?: Promise<Map<string, CachedPromptFile>>;
  markerRulesPromise?: Promise<MarkerRule[]>;
}

const PROMPT_FILE_SELECT = { name: true, text: true, fileVersion: true } as const;

const defaultFetcher: PromptCacheFetcher = {
  fetchAllGenerationFiles: () =>
    prisma.promptGenerationsFiles.findMany({ select: PROMPT_FILE_SELECT }),
  fetchGenerationFile: (name) =>
    prisma.promptGenerationsFiles.findUnique({ where: { name }, select: PROMPT_FILE_SELECT }),
  fetchGenerationFilesByNames: (names) =>
    prisma.promptGenerationsFiles.findMany({ where: { name: { in: names } }, select: PROMPT_FILE_SELECT }),
  fetchAllValidationFiles: () =>
    prisma.validationFiles.findMany({ select: PROMPT_FILE_SELECT }),
  fetchValidationFile: (name) =>
    prisma.validationFiles.findUnique({ where: { name }, select: PROMPT_FILE_SELECT }),
};

function toMap(rows: CachedPromptFile[]): Map<string, CachedPromptFile> {
  return new Map(rows.map((row) => [row.name, row]));
}

function loadIntoStore<T>(
  get: () => Promise<T> | undefined,
  set: (value: Promise<T> | undefined) => void,
  loader: () => Promise<T>,
): Promise<T> {
  const existing = get();
  if (existing) return existing;
  const pending = loader().catch((err) => {
    if (get() === pending) set(undefined);
    throw err;
  });
  set(pending);
  return pending;
}

export function createPromptCache(fetcher: PromptCacheFetcher = defaultFetcher) {
  const storage = new AsyncLocalStorage<PromptCacheStore>();

  function runWithPromptCache<T>(fn: () => T): T {
    if (storage.getStore()) return fn();
    return storage.run({}, fn);
  }

  function getGenerationFilesMap(): Promise<Map<string, CachedPromptFile>> {
    const store = storage.getStore();
    if (!store) return fetcher.fetchAllGenerationFiles().then(toMap);
    return loadIntoStore(
      () => store.generationFilesPromise,
      (value) => {
        store.generationFilesPromise = value;
      },
      () => fetcher.fetchAllGenerationFiles().then(toMap),
    );
  }

  async function getGenerationFile(name: string): Promise<CachedPromptFile | null> {
    if (!storage.getStore()) return fetcher.fetchGenerationFile(name);
    const map = await getGenerationFilesMap();
    return map.get(name) ?? null;
  }

  async function getGenerationFilesByNames(names: string[]): Promise<CachedPromptFile[]> {
    if (names.length === 0) return [];
    if (!storage.getStore()) return fetcher.fetchGenerationFilesByNames(names);
    const map = await getGenerationFilesMap();
    const result: CachedPromptFile[] = [];
    for (const name of new Set(names)) {
      const row = map.get(name);
      if (row) result.push(row);
    }
    return result;
  }

  function getValidationFilesMap(): Promise<Map<string, CachedPromptFile>> {
    const store = storage.getStore();
    if (!store) return fetcher.fetchAllValidationFiles().then(toMap);
    return loadIntoStore(
      () => store.validationFilesPromise,
      (value) => {
        store.validationFilesPromise = value;
      },
      () => fetcher.fetchAllValidationFiles().then(toMap),
    );
  }

  async function getValidationFile(name: string): Promise<CachedPromptFile | null> {
    if (!storage.getStore()) return fetcher.fetchValidationFile(name);
    const map = await getValidationFilesMap();
    return map.get(name) ?? null;
  }

  function getCachedMarkerRules(build: () => Promise<MarkerRule[]>): Promise<MarkerRule[]> {
    const store = storage.getStore();
    if (!store) return build();
    return loadIntoStore(
      () => store.markerRulesPromise,
      (value) => {
        store.markerRulesPromise = value;
      },
      build,
    );
  }

  // Прогрев обеих таблиц промптов на старте runPipeline и сборка компактного promptSnapshot.
  async function warmupPromptCacheAndSnapshot(): Promise<PromptSnapshot> {
    const [genMap, valMap] = await Promise.all([getGenerationFilesMap(), getValidationFilesMap()]);
    const generation: Record<string, number> = {};
    for (const [name, row] of genMap) {
      const parsed = Number.parseInt(row.fileVersion, 10);
      generation[name] = Number.isFinite(parsed) ? parsed : 1;
    }
    const validation: Record<string, number> = {};
    for (const [name, row] of valMap) {
      const parsed = Number.parseInt(row.fileVersion, 10);
      validation[name] = Number.isFinite(parsed) ? parsed : 1;
    }
    return { generation, validation };
  }

  return {
    runWithPromptCache,
    getGenerationFilesMap,
    getGenerationFile,
    getGenerationFilesByNames,
    getValidationFilesMap,
    getValidationFile,
    getCachedMarkerRules,
    warmupPromptCacheAndSnapshot,
  };
}

const defaultCache = createPromptCache();

export const {
  runWithPromptCache,
  getGenerationFilesMap,
  getGenerationFile,
  getGenerationFilesByNames,
  getValidationFilesMap,
  getValidationFile,
  getCachedMarkerRules,
  warmupPromptCacheAndSnapshot,
} = defaultCache;
