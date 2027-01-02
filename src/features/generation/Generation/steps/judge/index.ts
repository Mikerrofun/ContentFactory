// G4+G5. judge: параллельный Round-Robin ×3 (step = 1..3) с проверкой инвариантов сетки
// и условным шагом 4 (тай-брейк на троих при цикле 1 : 1 : 1).
import { getGenerationFile } from "@/shared/lib/prompt-cache";
import {
  JUDGE_BASE_PROMPT_FILE,
  JUDGE_RULES_FILE,
  JUDGE_TIEBREAKER_PROMPT_FILE,
  JUDGE_WINNER_SUMMARY_PROMPT_FILE,
} from "../../config/generation.config";
import type { Draft } from "../../types/generation-flow.types";
import { createDraftJudge, saveJudgeStep, setDraftJudgeWinner } from "./draft-judge";
import { runJudgeStep, runJudgeTiebreakerStep } from "./step";
import { selectWinnerSteps, summarizeWinnerProblems } from "./winner-summary";
import type {
  JudgeDeps,
  JudgeResult,
  JudgeStepInput,
  JudgeStepRecord,
  WinnerSummaryResult,
} from "./types";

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

async function loadTiebreakerPrompt(): Promise<string> {
  const row = await getGenerationFile(JUDGE_TIEBREAKER_PROMPT_FILE);
  if (!row) throw new Error(`Промпт-файл ${JUDGE_TIEBREAKER_PROMPT_FILE} не найден в БД`);
  return row.text;
}

async function loadSummaryPrompt(): Promise<string> {
  const row = await getGenerationFile(JUDGE_WINNER_SUMMARY_PROMPT_FILE);
  if (!row) throw new Error(`Промпт-файл ${JUDGE_WINNER_SUMMARY_PROMPT_FILE} не найден в БД`);
  return row.text;
}

function shuffle<T>(arr: readonly T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Формирует ровно 3 уникальные неупорядоченные пары из 3 драфтов с защитой от дублей и зеркальных матчей.
function buildRoundRobinPairs(drafts: readonly Draft[]): Array<{ step: number; left: Draft; right: Draft }> {
  if (drafts.length !== 3) {
    throw new Error(`judge: ожидалось ровно 3 драфта для Round-Robin, получено ${drafts.length}`);
  }
  const uniqueLabels = new Set(drafts.map((d) => d.label));
  if (uniqueLabels.size !== 3) {
    throw new Error("judge: метки драфтов должны быть уникальны");
  }

  // Канонический ключ пары [a, b].sort().join("|") исключает дубли и зеркальные пары (2v1 после 1v2).
  const seenPairs = new Set<string>();
  const appearances = new Map<string, number>();
  for (const d of drafts) appearances.set(d.label, 0);

  const pairs: Array<{ left: Draft; right: Draft }> = [];
  for (let i = 0; i < drafts.length; i += 1) {
    for (let j = i + 1; j < drafts.length; j += 1) {
      const a = drafts[i];
      const b = drafts[j];
      if (a.label === b.label) {
        throw new Error(`judge: недопустимый самоматч драфта ${a.label}`);
      }
      const key = [a.label, b.label].sort().join("|");
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      appearances.set(a.label, (appearances.get(a.label) ?? 0) + 1);
      appearances.set(b.label, (appearances.get(b.label) ?? 0) + 1);
      const flip = Math.random() < 0.5;
      pairs.push(flip ? { left: b, right: a } : { left: a, right: b });
    }
  }

  if (pairs.length !== 3 || seenPairs.size !== 3) {
    throw new Error(`judge: инвариант сетки нарушен (уникальных пар: ${seenPairs.size})`);
  }
  const counts = [...appearances.values()];
  if (counts.length !== 3 || counts.some((c) => c !== 2)) {
    throw new Error(`judge: инвариант участий нарушен (ожидалось 2, 2, 2, получено ${counts.join(", ")})`);
  }

  return shuffle(pairs).map((pair, idx) => ({ step: idx + 1, ...pair }));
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
  const loadTiebreaker = deps.loadTiebreakerPrompt ?? loadTiebreakerPrompt;
  const loadSummary = deps.loadSummaryPrompt ?? loadSummaryPrompt;
  const [{ rules, version }, basePrompt] = await Promise.all([load(), loadBase()]);

  const pairs = buildRoundRobinPairs(drafts);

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

  const pairwiseResults = await Promise.all(
    pairs.map((p) => runJudgeStep(p.step, { ...base, left: p.left, right: p.right }, chat)),
  );
  const steps: JudgeStepRecord[] = [...pairwiseResults].sort((a, b) => a.step - b.step);
  for (const s of steps) {
    await saveStep(draftJudgeId, s);
  }

  const wins = new Map<string, number>();
  for (const d of drafts) wins.set(d.label, 0);
  for (const s of steps) {
    if (!wins.has(s.winnerLabel)) {
      throw new Error(`judge: неизвестный winnerLabel "${s.winnerLabel}" на шаге ${s.step}`);
    }
    wins.set(s.winnerLabel, (wins.get(s.winnerLabel) ?? 0) + 1);
  }

  const totalWins = [...wins.values()].reduce((sum, w) => sum + w, 0);
  if (totalWins !== 3) {
    throw new Error(`judge: инвариант суммы побед нарушен (ожидалось 3, получено ${totalWins})`);
  }

  const sortedWins = [...wins.entries()].sort((a, b) => b[1] - a[1]);
  const pattern = sortedWins.map(([, w]) => w).join(",");

  let winnerLabel: string;
  if (pattern === "2,1,0") {
    winnerLabel = sortedWins[0][0];
  } else if (pattern === "1,1,1") {
    // Ленивая загрузка промпта тай-брейка только при реальном цикле 1:1:1.
    const tiebreakerPrompt = await loadTiebreaker();
    const step4 = await runJudgeTiebreakerStep(
      {
        tiebreakerPrompt,
        rules,
        drafts: [drafts[0], drafts[1], drafts[2]],
        preferences: "",
      },
      chat,
    );
    await saveStep(draftJudgeId, step4);
    steps.push(step4);
    winnerLabel = step4.winnerLabel;
  } else {
    throw new Error(`judge: неожиданное распределение побед Round-Robin (${pattern})`);
  }

  let summaryOutcome: WinnerSummaryResult | null = null;
  if (deps.chatSummary) {
    const winnerSteps = selectWinnerSteps(steps, winnerLabel);
    if (winnerSteps.length === 0) {
      summaryOutcome = {
        summary: null,
        cost: 0,
        goodCost: 0,
        model: null,
        fallback: false,
        attempts: 0,
        error: null,
      };
    } else {
      let summaryPrompt: string | null = null;
      let loadError: string | null = null;
      try {
        summaryPrompt = await loadSummary();
      } catch (err) {
        loadError = (err as Error).message;
      }
      if (summaryPrompt && summaryPrompt.trim().length > 0) {
        summaryOutcome = await summarizeWinnerProblems({
          winnerLabel,
          steps: winnerSteps,
          summaryPrompt,
          chat: deps.chatSummary,
        });
      } else {
        summaryOutcome = {
          summary: null,
          cost: 0,
          goodCost: 0,
          model: null,
          fallback: false,
          attempts: 0,
          error: loadError ?? `Промпт-файл ${JUDGE_WINNER_SUMMARY_PROMPT_FILE} пуст или не найден в БД`,
        };
      }
    }
  }

  const winner = byLabel(winnerLabel);
  if (summaryOutcome && !deps.saveWinnerSummary) {
    await setWinner(draftJudgeId, winner.label, {
      winnerAngleId: winner.angleId,
      winnerInstruction: winner.instruction,
      winnerProblemsSummary: summaryOutcome.summary,
    });
  } else {
    await setWinner(draftJudgeId, winner.label, {
      winnerAngleId: winner.angleId,
      winnerInstruction: winner.instruction,
    });
    if (summaryOutcome && deps.saveWinnerSummary) {
      await deps.saveWinnerSummary(draftJudgeId, summaryOutcome.summary);
    }
  }

  const cost = steps.reduce((sum, s) => sum + (s.cost ?? 0), 0);
  const goodCost = steps.reduce((sum, s) => sum + (s.goodCost ?? s.cost ?? 0), 0);
  const attempts = steps.reduce((sum, s) => sum + (s.attempts ?? 1), 0);
  const fallback = steps.some((s) => Boolean(s.fallback));
  const model = [...steps].reverse().find((s) => s.model)?.model ?? null;
  return {
    winner,
    steps,
    promptFileVersion: version,
    cost,
    goodCost,
    model,
    fallback,
    attempts,
    ...(summaryOutcome
      ? {
          winnerProblemsSummary: summaryOutcome.summary,
          summaryCost: summaryOutcome.cost,
          summaryGoodCost: summaryOutcome.goodCost,
          summaryModel: summaryOutcome.model,
          summaryFallback: summaryOutcome.fallback,
          summaryAttempts: summaryOutcome.attempts,
          summaryError: summaryOutcome.error,
        }
      : {}),
  };
}
