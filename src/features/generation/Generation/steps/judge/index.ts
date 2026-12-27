// G4+G5. judge: создаёт DraftJudge (3 драфта), сравнивает 1v2 → победитель vs 3, пишет шаги, winnerLabel, winnerAngleId и winnerInstruction.
import { getGenerationFile } from "@/shared/lib/prompt-cache";
import { JUDGE_BASE_PROMPT_FILE, JUDGE_RULES_FILE } from "../../config/generation.config";
import type { Draft } from "../../types/generation-flow.types";
import { createDraftJudge, saveJudgeStep, setDraftJudgeWinner } from "./draft-judge";
import { runJudgeStep } from "./step";
import type { JudgeDeps, JudgeResult, JudgeStepInput } from "./types";

async function loadRules(): Promise<{ rules: string; version: string }> {
  const row = await getGenerationFile(JUDGE_RULES_FILE);
  if (!row) throw new Error(`Промпт-файл ${JUDGE_RULES_FILE} не найден в БД`);
  return { rules: row.text, version: row.fileVersion };
}

async function loadBasePrompt(): Promise<string> {
  const row = await getGenerationFile(JUDGE_BASE_PROMPT_FILE);
  if (!row) throw new Error(`Промпт-файл ${JUDGE_BASE_PROMPT_FILE} не найден в БД`);
  return row.text;
}

export async function judgeDrafts(
  generatedPostId: string,
  drafts: Draft[],
  chat: JudgeDeps["chat"],
  deps: JudgeDeps = {},
): Promise<JudgeResult> {
  if (!chat) throw new Error("judge: chat обязателен");
  const load = deps.loadRules ?? loadRules;
  const loadBase = deps.loadBasePrompt ?? loadBasePrompt;
  const [{ rules, version }, basePrompt] = await Promise.all([load(), loadBase()]);

  const create = deps.createDraftJudge ?? createDraftJudge;
  const saveStep = deps.saveStep ?? saveJudgeStep;
  const setWinner = deps.setWinner ?? setDraftJudgeWinner;

  const draftJudgeId = await create({ generatedPostId, promptFileVersion: version, drafts });

  const base: Omit<JudgeStepInput, "left" | "right"> = {
    basePrompt,
    rules,
    preferences: "",
  };

  const byLabel = (l: string) => drafts.find((d) => d.label === l)!;

  // Шаг 1: случайная пара из трёх драфтов (рандомный порядок).
  const shuffled = [...drafts];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const [first, second, remaining] = shuffled;

  const step1 = await runJudgeStep(1, { ...base, left: first, right: second }, chat);
  await saveStep(draftJudgeId, step1);

  // Шаг 2: победитель шага 1 vs оставшийся драфт.
  const step2 = await runJudgeStep(2, { ...base, left: byLabel(step1.winnerLabel), right: remaining }, chat);
  await saveStep(draftJudgeId, step2);

  const winner = byLabel(step2.winnerLabel);
  await setWinner(draftJudgeId, winner.label, {
    winnerAngleId: winner.angleId,
    winnerInstruction: winner.instruction,
  });

  // Судья делает 2 независимых попарных сравнения (1v2 и Победитель vs 3): оба успешных вызова полезны.
  const cost = (step1.cost ?? 0) + (step2.cost ?? 0);
  const goodCost = (step1.goodCost ?? step1.cost ?? 0) + (step2.goodCost ?? step2.cost ?? 0);
  const attempts = (step1.attempts ?? 1) + (step2.attempts ?? 1);
  const fallback = Boolean(step1.fallback || step2.fallback);
  const model = step2.model ?? step1.model ?? null;
  return { winner, steps: [step1, step2], promptFileVersion: version, cost, goodCost, model, fallback, attempts };
}
