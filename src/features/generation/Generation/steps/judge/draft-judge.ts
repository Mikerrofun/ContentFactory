// G4. DraftJudge: создаёт запись DraftJudge (FK GeneratedPost) + 3 драфта в JSON.
import { prisma } from "@/db/prisma";
import type { Draft } from "../../types/generation-flow.types";
import type { JudgeDeps } from "./types";

export type DraftJudgeClient = Pick<typeof prisma, "draftJudge">;

export interface DraftJudgeDeps extends JudgeDeps {
  client?: DraftJudgeClient;
}

export async function createDraftJudge(
  meta: { generatedPostId: string; promptFileVersion: string; drafts: Draft[] },
  deps: DraftJudgeDeps = {},
): Promise<string> {
  const client = deps.client ?? prisma;
  const row = await client.draftJudge.create({
    data: {
      generatedPostId: meta.generatedPostId,
      promptFileVersion: meta.promptFileVersion,
      drafts: meta.drafts as unknown as import("@/generated/prisma/client").Prisma.InputJsonValue,
      winnerLabel: "",
    },
    select: { id: true },
  });
  return row.id;
}

export async function saveJudgeStep(
  draftJudgeId: string,
  step: import("./types").JudgeStepRecord,
  deps: DraftJudgeDeps = {},
): Promise<void> {
  const client = deps.client ?? prisma;
  await client.draftJudge.update({
    where: { id: draftJudgeId },
    data: {
      steps: {
        create: {
          step: step.step,
          leftLabel: step.leftLabel,
          rightLabel: step.rightLabel,
          thirdLabel: step.thirdLabel ?? null,
          winnerLabel: step.winnerLabel,
          justification: step.justification,
        },
      },
    },
  });
}

export async function setDraftJudgeWinner(
  draftJudgeId: string,
  winnerLabel: string,
  meta?: { winnerAngleId?: string | null; winnerInstruction?: string | null },
  deps: DraftJudgeDeps = {},
): Promise<void> {
  const client = deps.client ?? prisma;
  await client.draftJudge.update({
    where: { id: draftJudgeId },
    data: {
      winnerLabel,
      ...(meta?.winnerAngleId !== undefined ? { winnerAngleId: meta.winnerAngleId } : {}),
      ...(meta?.winnerInstruction !== undefined ? { winnerInstruction: meta.winnerInstruction } : {}),
    },
  });
}