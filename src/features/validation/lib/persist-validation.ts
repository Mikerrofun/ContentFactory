// Персист валидации: один insert ValidationRun (объект целиком) + upsert BestPassport.
// Метрики живут внутри JSON паспорта (schema.md §2.1) — отдельных скалярных колонок нет.
import { createHash } from "node:crypto";
import { prisma } from "@/db/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { pillarToPostType } from "@/features/generation/BodyGeneration/lib/persist-generation";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type { TextPassport } from "../Validation/steps/analyst/types";

export function inputHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export interface SaveValidationRunInput {
  generatedPostId: string | null;
  pipelineRunId: string | null;
  pillar: Pillar;
  inputText: string;
  analysis: Array<{ round: number; model: string; cost: number; promptVersion: string; passport: TextPassport }>;
}

export type ValidationRunClient = Pick<typeof prisma, "validationRun">;

export interface PersistValidationDeps {
  client?: ValidationRunClient;
}

// Один прогон валидации на generatedPostId (@unique): повтор с тем же inputHash пропускаем
// (идемпотентные перепрогоны), с другим — перезаписываем (текст изменился под тем же id).
export async function saveValidationRun(report: SaveValidationRunInput, deps: PersistValidationDeps = {}): Promise<string | null> {
  const client = deps.client ?? prisma;
  const hash = inputHash(report.inputText);
  const base = {
    pipelineRunId: report.pipelineRunId,
    targetKind: "generated",
    inputText: report.inputText,
    inputHash: hash,
    type: pillarToPostType(report.pillar),
    analysis: report.analysis as unknown as Prisma.InputJsonValue,
    checks: [] as unknown as Prisma.InputJsonValue,
  };
  if (!report.generatedPostId) {
    const row = await client.validationRun.create({ data: { ...base, generatedPostId: null }, select: { id: true } });
    return row.id;
  }
  const existing = await client.validationRun.findUnique({
    where: { generatedPostId: report.generatedPostId },
    select: { id: true, inputHash: true },
  });
  if (existing && existing.inputHash === hash) {
    console.log(`[validation] ValidationRun ${existing.id} уже есть для этого текста — пропускаю повтор`);
    return existing.id;
  }
  if (existing) {
    await client.validationRun.update({ where: { generatedPostId: report.generatedPostId }, data: base });
    return existing.id;
  }
  const row = await client.validationRun.create({ data: { ...base, generatedPostId: report.generatedPostId }, select: { id: true } });
  return row.id;
}

export interface UpsertBestPassportInput {
  chunkId: string;
  inputText: string;
  passport: TextPassport;
  llmModel: string | null;
  llmPromptVersion: string | null;
}

export type BestPassportClient = Pick<typeof prisma, "bestPassport">;

// Upsert паспорта BEST: passports — массив истории версий промпта (дописываем запись);
// тот же promptVersion перезаписывает последнюю запись, новый — добавляет.
export async function upsertBestPassport(input: UpsertBestPassportInput, deps: { client?: BestPassportClient } = {}): Promise<void> {
  const client = deps.client ?? prisma;
  const hash = inputHash(input.inputText);
  const existing = await client.bestPassport.findUnique({ where: { chunkId: input.chunkId }, select: { passports: true } });
  const prev = Array.isArray(existing?.passports) ? (existing!.passports as Array<Record<string, unknown>>) : [];
  const entry = { round: 1, promptVersion: input.llmPromptVersion, passport: input.passport } as unknown as Record<string, unknown>;
  const last = prev[prev.length - 1];
  const passports = last && last.promptVersion === input.llmPromptVersion ? [...prev.slice(0, -1), entry] : [...prev, entry];
  await client.bestPassport.upsert({
    where: { chunkId: input.chunkId },
    create: {
      chunkId: input.chunkId,
      inputHash: hash,
      passports: passports as unknown as Prisma.InputJsonValue,
      llmModel: input.llmModel,
      llmPromptVersion: input.llmPromptVersion,
      llmProcessedAt: new Date(),
    },
    update: {
      inputHash: hash,
      passports: passports as unknown as Prisma.InputJsonValue,
      llmModel: input.llmModel,
      llmPromptVersion: input.llmPromptVersion,
      llmProcessedAt: new Date(),
    },
  });
}
