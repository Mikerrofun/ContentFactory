// G3. multi-gen ×3: три независимых вызова (t + фикс. инструкция). Прошлые драфты не передаём.
// Каждый вызов — cleanPrompt + инструкция слота; withRetry внутри chatTemp (chatWithFallback).
// Три запроса идут ПАРАЛЛЕЛЬНО (Promise.all) — латентность шага падает примерно втрое.
// Порядок результата сохраняется (label 1/2/3) — Promise.all не меняет порядок.
import { withRetry } from "@/shared/lib/net/with-retry";
import { DRAFT_SLOTS } from "../../config/generation.config";
import type { ChatMessage } from "../../../BodyGeneration/lib/chat-types";
import type { ChatTempFn, Draft } from "./types";

function messages(cleanPrompt: string, instruction: string): ChatMessage[] {
  return [
    { role: "system", content: cleanPrompt },
    { role: "user", content: instruction },
  ];
}

export async function generateDrafts(cleanPrompt: string, chatTemp: ChatTempFn): Promise<Draft[]> {
  return Promise.all(
    DRAFT_SLOTS.map(async (slot) => {
      const llm = await withRetry(() => chatTemp(messages(cleanPrompt, slot.instruction), slot.temperature), {
        attempts: 3,
        backoffMs: 1500,
      });
      return {
        label: slot.label,
        text: llm.text.trim(),
        temperature: slot.temperature,
        instruction: slot.instruction,
        model: llm.model,
        fallback: llm.fallback,
      } satisfies Draft;
    }),
  );
}