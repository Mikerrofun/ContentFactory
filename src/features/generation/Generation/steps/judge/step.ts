// G5. Один шаг сравнения двух драфтов: basePrompt + rules + left/right (+ t/инструкция) → winner+justification.
// Порядок пары случайный (шафл в index.ts); шаг 2 = победитель шага 1 vs оставшийся.
// Прошлые ошибки (невалидный JSON) передаём в следующий user-message.
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import type { ChatMessage } from "../../../BodyGeneration/lib/chat-types";
import type { JudgeStepInput } from "./types";
import type { JudgeStepRecord } from "./types";

interface RawVerdict {
  winner?: string;
  justification?: string;
}

// Достаёт первый СБАЛАНСИРОВАННЫЙ JSON-объект из ответа модели: снимает markdown-фенсы
// и считает скобки с учётом строк/экранирования. Жадная /\{[\s\S]*\}/ ломалась, если
// модель добавляла пример формата, второй объект или прозу со скобками.
function extractJsonObject(raw: string): string | null {
  const text = raw.replace(/```[a-z]*/gi, "");
  const start = text.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function parseVerdict(raw: string): { winner: string; justification: string } | null {
  const jsonText = extractJsonObject(raw);
  if (!jsonText) return null;
  try {
    const json = JSON.parse(jsonText) as RawVerdict;
    if (!json.winner || !json.justification) return null;
    return { winner: String(json.winner), justification: String(json.justification) };
  } catch {
    return null;
  }
}

// Приводит winner к метке одного из двух драфтов: точное совпадение, «left»/«right»,
// либо цифра внутри строки («Драфт 1», «draft 2», «вариант 3»).
function resolveWinner(value: string, left: { label: string }, right: { label: string }): string | null {
  const v = value.trim().toLowerCase();
  if (v === left.label.toLowerCase()) return left.label;
  if (v === right.label.toLowerCase()) return right.label;
  if (v === "left") return left.label;
  if (v === "right") return right.label;
  for (const d of v.match(/\d+/g) ?? []) {
    if (d === left.label) return left.label;
    if (d === right.label) return right.label;
  }
  return null;
}

function draftBlock(label: string, text: string): string {
  return `<draft label="${label}">\n${text}\n</draft>`;
}

function buildMessages(input: JudgeStepInput, error: string | null): ChatMessage[] {
  const user = [
    input.rules,
    draftBlock(input.left.label, input.left.text),
    draftBlock(input.right.label, input.right.text),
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
  for (let attempt = 1; attempt <= RETRY_DEFAULTS.validateAttempts; attempt += 1) {
    const messages = buildMessages(input, lastError);
    const llm = await chat(messages);
    const verdict = parseVerdict(llm.text);
    const winner = verdict ? resolveWinner(verdict.winner, left, right) : null;
    if (verdict && winner) {
      return {
        step: stepNumber,
        leftLabel: left.label,
        rightLabel: right.label,
        winnerLabel: winner,
        justification: verdict.justification,
        cost: llm.cost ?? 0,
      };
    }
    lastError = "Ответ не содержит корректный JSON с winner (label одного из драфтов) и justification.";
    console.warn(
      `[judge] шаг ${stepNumber}, попытка ${attempt}: невалидный вердикт — ${llm.text.slice(0, 500)}`,
    );
  }
  throw new Error("judge: не удалось получить валидный вердикт");
}
