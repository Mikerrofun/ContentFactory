// G5. Один шаг сравнения двух драфтов: basePrompt + rules + left/right (+ t/инструкция) → winner+justification.
// Порядок left/right детерминированный (без рандома): шаг 1 = 1 vs 2, шаг 2 = победитель vs оставшийся.
// Прошлые ошибки (невалидный JSON) передаём в следующий user-message.
import { withRetry } from "@/shared/lib/net/with-retry";
import { JUDGE_MAX_ATTEMPTS } from "../../config/generation.config";
import type { ChatMessage } from "../../../BodyGeneration/lib/chat-types";
import type { JudgeStepInput } from "./types";
import type { JudgeStepRecord } from "./types";

interface RawVerdict {
  winner?: string;
  justification?: string;
}

function parseVerdict(raw: string): { winner: string; justification: string } | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const json = JSON.parse(match[0]) as RawVerdict;
    if (!json.winner || !json.justification) return null;
    return { winner: String(json.winner), justification: String(json.justification) };
  } catch {
    return null;
  }
}

function draftBlock(label: string, text: string, temperature: number, instruction: string): string {
  return `<draft label="${label}" temperature="${temperature}" instruction="${instruction}">\n${text}\n</draft>`;
}

function buildMessages(input: JudgeStepInput, error: string | null): ChatMessage[] {
  const user = [
    input.rules,
    draftBlock(input.left.label, input.left.text, input.left.temperature, input.left.instruction),
    draftBlock(input.right.label, input.right.text, input.right.temperature, input.right.instruction),
    input.preferences ? `Предпочтения (самообучение):\n${input.preferences}` : "",
    error
      ? `Прошлая попытка невалидна: ${error}\nВерни строго JSON {"winner":"<label>","justification":"..."}.`
      : 'Верни строго JSON {"winner":"<label победителя>","justification":"обоснование"}.',
  ]
    .filter(Boolean)
    .join("\n\n");
  return [
    { role: "system", content: input.basePrompt },
    { role: "user", content: user },
  ];
}

// Детерминированный порядок: победитель шага 1 сравнивается с оставшимся драфтом.
export async function runJudgeStep(
  stepNumber: number,
  input: JudgeStepInput,
  chat: import("../../../BodyGeneration/lib/chat-types").ChatFn,
): Promise<JudgeStepRecord> {
  const { left, right } = input;

  let lastError: string | null = null;
  for (let attempt = 1; attempt <= JUDGE_MAX_ATTEMPTS; attempt += 1) {
    const messages = buildMessages(input, lastError);
    const llm = await withRetry(() => chat(messages), { attempts: 3, backoffMs: 1500 });
    const verdict = parseVerdict(llm.text);
    if (verdict && (verdict.winner === left.label || verdict.winner === right.label)) {
      return {
        step: stepNumber,
        leftLabel: left.label,
        rightLabel: right.label,
        winnerLabel: verdict.winner,
        justification: verdict.justification,
      };
    }
    lastError = "Ответ не содержит корректный JSON с winner (label одного из драфтов) и justification.";
  }
  throw new Error("judge: не удалось получить валидный вердикт");
}