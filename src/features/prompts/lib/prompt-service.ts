// Транзакционный сервис PromptRevision: updatePrompt, rollbackPrompt, backfill, export.
// Инварианты (BeforeLearningPlan §3.3):
// - Следующая версия ВСЕГДА COALESCE(MAX(version), 0) + 1 под FOR UPDATE (никогда active + 1).
// - Откат на 1 шаг ВСЕГДА идёт на activeRev.baseVersion (никогда version - 1).
// - contentHash запрещает дубли текстов и защищает от случайного сида старого .md поверх отката.
import { writeFileSync } from "node:fs";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/db/prisma";
import { withDbRetry } from "@/shared/lib/net/db-retry";
import { ALL_PROMPT_FILES, getPromptFileDefinitions } from "../config/prompt-files.config";
import type {
  PromptRegistry,
  PromptRevisionRecord,
  PromptRevisionStore,
  PromptRevisionTx,
  PromptSwitchEvent,
  RollbackPromptOptions,
  RollbackPromptResult,
  UpdatePromptOptions,
  UpdatePromptResult,
  WorkingPromptRow,
} from "../types/prompt-revision.types";
import { computeUnifiedDiff, hashPromptText, normalizePromptText } from "./normalize";
import { validatePromptContent } from "./validate";

export class PromptStaleSeedError extends Error {
  readonly existingVersion: number;
  readonly activeVersion: number;

  constructor(name: string, existingVersion: number, activeVersion: number) {
    super(
      `[prompts] В .md для "${name}" лежит старая версия v${existingVersion}, а в БД активна v${activeVersion} (возможно, после отката) — выполни npm run prompts:export или укажи --force-restore`,
    );
    this.name = "PromptStaleSeedError";
    this.existingVersion = existingVersion;
    this.activeVersion = activeVersion;
  }
}

function parseSwitchEvents(raw: unknown): PromptSwitchEvent[] {
  if (!Array.isArray(raw)) return [];
  return raw as PromptSwitchEvent[];
}

function toRecord(row: {
  id: string;
  registry: string;
  name: string;
  version: number;
  baseVersion: number | null;
  text: string;
  contentHash: string;
  diffFromPrev: string | null;
  changeSource: string;
  comment: string | null;
  switchEvents: unknown;
}): PromptRevisionRecord {
  return {
    id: row.id,
    registry: row.registry as PromptRegistry,
    name: row.name,
    version: row.version,
    baseVersion: row.baseVersion,
    text: row.text,
    contentHash: row.contentHash,
    diffFromPrev: row.diffFromPrev,
    changeSource: row.changeSource,
    comment: row.comment,
    switchEvents: Array.isArray(row.switchEvents) ? (row.switchEvents as PromptSwitchEvent[]) : null,
  };
}

function createPrismaStore(): PromptRevisionStore {
  return {
    transaction<T>(fn: (tx: PromptRevisionTx) => Promise<T>): Promise<T> {
      // Ретраим транзакцию целиком снаружи (а не отдельные запросы внутри):
      // операции updatePrompt/rollbackPrompt полностью идемпотентны благодаря contentHash + FOR UPDATE.
      return withDbRetry(
        () =>
          prisma.$transaction(async (ptx) => {
            const adapter: PromptRevisionTx = {
              async lockWorkingRow(registry, name) {
                // FOR UPDATE сериализует параллельные правки одного файла (race condition D).
                const rows =
                  registry === "generation"
                    ? await ptx.$queryRaw<WorkingPromptRow[]>(
                        Prisma.sql`SELECT id, name, text, "fileVersion", "order", "activeRevisionId" FROM "PromptGenerationsFiles" WHERE name = ${name} FOR UPDATE`,
                      )
                    : await ptx.$queryRaw<WorkingPromptRow[]>(
                        Prisma.sql`SELECT id, name, text, "fileVersion", "order", "activeRevisionId" FROM "ValidationFiles" WHERE name = ${name} FOR UPDATE`,
                      );
                return rows[0] ?? null;
              },

              async findRevisionById(id) {
                const row = await ptx.promptRevision.findUnique({ where: { id } });
                return row ? toRecord(row) : null;
              },

              async findRevisionByHash(registry, name, contentHash) {
                const row = await ptx.promptRevision.findUnique({
                  where: { registry_name_contentHash: { registry, name, contentHash } },
                });
                return row ? toRecord(row) : null;
              },

              async findRevisionByVersion(registry, name, version) {
                const row = await ptx.promptRevision.findUnique({
                  where: { registry_name_version: { registry, name, version } },
                });
                return row ? toRecord(row) : null;
              },

              async getMaxVersion(registry, name) {
                const rows = await ptx.$queryRaw<Array<{ max_ver: number }>>(
                  Prisma.sql`SELECT COALESCE(MAX(version), 0)::int AS max_ver FROM "PromptRevision" WHERE registry = ${registry} AND name = ${name}`,
                );
                return rows[0]?.max_ver ?? 0;
              },

              async createRevision(data) {
                const created = await ptx.promptRevision.create({
                  data: {
                    registry: data.registry,
                    name: data.name,
                    version: data.version,
                    baseVersion: data.baseVersion,
                    text: data.text,
                    contentHash: data.contentHash,
                    diffFromPrev: data.diffFromPrev,
                    changeSource: data.changeSource,
                    comment: data.comment,
                    switchEvents:
                      data.switchEvents === null
                        ? Prisma.DbNull
                        : (data.switchEvents as unknown as Prisma.InputJsonValue),
                  },
                });
                return toRecord(created);
              },

              async updateRevisionSwitchEvents(id, switchEvents) {
                await ptx.promptRevision.update({
                  where: { id },
                  data: { switchEvents: switchEvents as unknown as Prisma.InputJsonValue },
                });
              },

              async upsertWorkingRow(registry, data) {
                const updateData = {
                  text: data.text,
                  fileVersion: data.fileVersion,
                  activeRevisionId: data.activeRevisionId,
                  ...(data.order !== undefined ? { order: data.order } : {}),
                };
                const createData = {
                  name: data.name,
                  text: data.text,
                  fileVersion: data.fileVersion,
                  activeRevisionId: data.activeRevisionId,
                  order: data.order ?? null,
                };
                if (registry === "generation") {
                  await ptx.promptGenerationsFiles.upsert({
                    where: { name: data.name },
                    update: updateData,
                    create: createData,
                  });
                } else {
                  await ptx.validationFiles.upsert({
                    where: { name: data.name },
                    update: updateData,
                    create: createData,
                  });
                }
              },

              async updateWorkingRowOrder(registry, name, order) {
                if (registry === "generation") {
                  await ptx.promptGenerationsFiles.update({ where: { name }, data: { order } });
                } else {
                  await ptx.validationFiles.update({ where: { name }, data: { order } });
                }
              },
            };
            return fn(adapter);
          }),
        { label: "prompts.transaction" },
      );
    },
  };
}

export function createPromptService(store: PromptRevisionStore = createPrismaStore()) {
  async function updatePrompt(
    registry: PromptRegistry,
    name: string,
    rawText: string,
    opts: UpdatePromptOptions,
  ): Promise<UpdatePromptResult> {
    const text = normalizePromptText(rawText);
    const contentHash = hashPromptText(text);
    if (!opts.skipValidation) {
      validatePromptContent(name, text);
    }

    return store.transaction(async (tx) => {
      const working = await tx.lockWorkingRow(registry, name);
      let activeRev: PromptRevisionRecord | null = null;

      if (working?.activeRevisionId) {
        activeRev = await tx.findRevisionById(working.activeRevisionId);
      } else if (working) {
        // Ленивый бэкфилл для старой строки без activeRevisionId.
        const existingNorm = normalizePromptText(working.text);
        const existingHash = hashPromptText(existingNorm);
        const byHash = await tx.findRevisionByHash(registry, name, existingHash);
        if (byHash) {
          activeRev = byHash;
        } else {
          const parsedVer = Number.parseInt(working.fileVersion, 10);
          const maxVer = await tx.getMaxVersion(registry, name);
          const baselineVer = Number.isFinite(parsedVer) && parsedVer > maxVer ? parsedVer : maxVer + 1;
          activeRev = await tx.createRevision({
            registry,
            name,
            version: baselineVer,
            baseVersion: null,
            text: existingNorm,
            contentHash: existingHash,
            diffFromPrev: null,
            changeSource: "seed",
            comment: "auto-backfill baseline",
            switchEvents: null,
          });
        }
        await tx.upsertWorkingRow(registry, {
          name,
          text: activeRev.text,
          fileVersion: String(activeRev.version),
          activeRevisionId: activeRev.id,
        });
      }

      // Случай A: хэш совпал с активной ревизией → no-op.
      if (activeRev && activeRev.contentHash === contentHash) {
        if (opts.order !== undefined && working && working.order !== opts.order) {
          await tx.updateWorkingRowOrder(registry, name, opts.order);
        }
        return { status: "unchanged", version: activeRev.version, revisionId: activeRev.id };
      }

      // Случай B: хэш уже существует в истории PromptRevision (например, откатанная v8).
      const existingRev = await tx.findRevisionByHash(registry, name, contentHash);
      if (existingRev) {
        if (opts.changeSource === "seed" && !opts.forceRestore) {
          throw new PromptStaleSeedError(name, existingRev.version, activeRev?.version ?? existingRev.version);
        }
        const fromVersion = activeRev?.version ?? existingRev.version;
        const events = parseSwitchEvents(existingRev.switchEvents);
        events.push({
          action: "restored",
          fromVersion,
          reason: opts.comment ?? "restored",
          at: new Date().toISOString(),
        });
        await tx.updateRevisionSwitchEvents(existingRev.id, events);
        await tx.upsertWorkingRow(registry, {
          name,
          text: existingRev.text,
          fileVersion: String(existingRev.version),
          activeRevisionId: existingRev.id,
          order: opts.order,
        });
        return { status: "restored", version: existingRev.version, revisionId: existingRev.id, fromVersion };
      }

      // Случай C: уникальный новый текст → строго MAX(version) + 1 и baseVersion = activeRev.version.
      const nextVersion = (await tx.getMaxVersion(registry, name)) + 1;
      const baseVersion = activeRev ? activeRev.version : null;
      const diffFromPrev = activeRev ? computeUnifiedDiff(activeRev.text, text) : null;

      const created = await tx.createRevision({
        registry,
        name,
        version: nextVersion,
        baseVersion,
        text,
        contentHash,
        diffFromPrev,
        changeSource: opts.changeSource,
        comment: opts.comment ?? null,
        switchEvents: null,
      });

      await tx.upsertWorkingRow(registry, {
        name,
        text: created.text,
        fileVersion: String(created.version),
        activeRevisionId: created.id,
        order: opts.order,
      });

      return { status: "created", version: created.version, revisionId: created.id, baseVersion };
    });
  }

  async function rollbackPrompt(
    registry: PromptRegistry,
    name: string,
    opts: RollbackPromptOptions,
  ): Promise<RollbackPromptResult> {
    return store.transaction(async (tx) => {
      const working = await tx.lockWorkingRow(registry, name);
      if (!working || !working.activeRevisionId) {
        throw new Error(`[prompts] Файл "${name}" (${registry}) не найден или не имеет activeRevisionId`);
      }

      const fromRev = await tx.findRevisionById(working.activeRevisionId);
      if (!fromRev) {
        throw new Error(`[prompts] Активная ревизия ${working.activeRevisionId} для "${name}" не найдена`);
      }

      // Откат на 1 шаг всегда идёт строго на baseVersion (перепрыгивая откатанные ветки вроде v8).
      const targetVersion =
        opts.targetVersion !== undefined
          ? opts.targetVersion
          : fromRev.baseVersion;

      if (targetVersion === null || targetVersion === undefined) {
        throw new Error(
          `[prompts] Откат для "${name}" (v${fromRev.version}) невозможен: baseVersion отсутствует`,
        );
      }

      const toRev = await tx.findRevisionByVersion(registry, name, targetVersion);
      if (!toRev) {
        throw new Error(`[prompts] Целевая версия v${targetVersion} для "${name}" (${registry}) не найдена`);
      }

      if (fromRev.id === toRev.id) {
        return { status: "unchanged", version: fromRev.version, revisionId: fromRev.id };
      }

      const now = new Date().toISOString();
      const fromEvents = parseSwitchEvents(fromRev.switchEvents);
      fromEvents.push({
        action: "rolled_back",
        toVersion: toRev.version,
        reason: opts.reason,
        at: now,
      });
      await tx.updateRevisionSwitchEvents(fromRev.id, fromEvents);

      const toEvents = parseSwitchEvents(toRev.switchEvents);
      toEvents.push({
        action: "activated_via_rollback",
        fromVersion: fromRev.version,
        reason: opts.reason,
        at: now,
      });
      await tx.updateRevisionSwitchEvents(toRev.id, toEvents);

      await tx.upsertWorkingRow(registry, {
        name,
        text: toRev.text,
        fileVersion: String(toRev.version),
        activeRevisionId: toRev.id,
      });

      return { status: "rolled_back", fromVersion: fromRev.version, toVersion: toRev.version, revisionId: toRev.id };
    });
  }

  return { updatePrompt, rollbackPrompt };
}

const defaultService = createPromptService();
export const updatePrompt = defaultService.updatePrompt;
export const rollbackPrompt = defaultService.rollbackPrompt;

// Стартовый бэкфилл всех существующих строк PromptGenerationsFiles и ValidationFiles в PromptRevision.
export async function backfillPromptRevisions(): Promise<{ generation: number; validation: number }> {
  let genCount = 0;
  let valCount = 0;

  const genRows = await prisma.promptGenerationsFiles.findMany({ where: { activeRevisionId: null } });
  for (const row of genRows) {
    await backfillSingleRow("generation", row);
    genCount += 1;
  }

  const valRows = await prisma.validationFiles.findMany({ where: { activeRevisionId: null } });
  for (const row of valRows) {
    await backfillSingleRow("validation", row);
    valCount += 1;
  }

  return { generation: genCount, validation: valCount };
}

async function backfillSingleRow(
  registry: PromptRegistry,
  row: { id: string; name: string; text: string; fileVersion: string },
): Promise<void> {
  const normalized = normalizePromptText(row.text);
  const contentHash = hashPromptText(normalized);
  const parsedVersion = Number.parseInt(row.fileVersion, 10);

  await withDbRetry(
    () =>
      prisma.$transaction(async (ptx) => {
        let rev = await ptx.promptRevision.findUnique({
          where: { registry_name_contentHash: { registry, name: row.name, contentHash } },
        });
        if (!rev) {
          const maxRows = await ptx.$queryRaw<Array<{ max_ver: number }>>(
            Prisma.sql`SELECT COALESCE(MAX(version), 0)::int AS max_ver FROM "PromptRevision" WHERE registry = ${registry} AND name = ${row.name}`,
          );
          const maxVer = maxRows[0]?.max_ver ?? 0;
          const version = Number.isFinite(parsedVersion) && parsedVersion > maxVer ? parsedVersion : maxVer + 1;
          rev = await ptx.promptRevision.create({
            data: {
              registry,
              name: row.name,
              version,
              baseVersion: null,
              text: normalized,
              contentHash,
              diffFromPrev: null,
              changeSource: "seed",
              comment: "initial backfill",
              switchEvents: Prisma.DbNull,
            },
          });
        }

        if (registry === "generation") {
          await ptx.promptGenerationsFiles.update({
            where: { id: row.id },
            data: { activeRevisionId: rev.id, fileVersion: String(rev.version), text: rev.text },
          });
        } else {
          await ptx.validationFiles.update({
            where: { id: row.id },
            data: { activeRevisionId: rev.id, fileVersion: String(rev.version), text: rev.text },
          });
        }
      }),
    { label: `prompts.backfill:${row.name}` },
  );
}

// Экспорт активных текстов из БД обратно в канонические .md-файлы (страховка и синхронизация после отката).
export async function exportPromptsToFiles(opts: { registry?: PromptRegistry; names?: string[] } = {}): Promise<
  Array<{ registry: PromptRegistry; name: string; path: string; version: string }>
> {
  const defs = opts.registry ? getPromptFileDefinitions(opts.registry) : ALL_PROMPT_FILES;
  const targets = opts.names ? defs.filter((d) => opts.names!.includes(d.name)) : defs;

  const [genRows, valRows] = await Promise.all([
    prisma.promptGenerationsFiles.findMany({ select: { name: true, text: true, fileVersion: true } }),
    prisma.validationFiles.findMany({ select: { name: true, text: true, fileVersion: true } }),
  ]);

  const genMap = new Map(genRows.map((r) => [r.name, r]));
  const valMap = new Map(valRows.map((r) => [r.name, r]));
  const exported: Array<{ registry: PromptRegistry; name: string; path: string; version: string }> = [];

  for (const def of targets) {
    const row = def.registry === "generation" ? genMap.get(def.name) : valMap.get(def.name);
    if (!row) continue;
    const content = normalizePromptText(row.text) + "\n";
    writeFileSync(def.path, content, "utf8");
    exported.push({ registry: def.registry, name: def.name, path: def.path, version: row.fileVersion });
  }

  return exported;
}
