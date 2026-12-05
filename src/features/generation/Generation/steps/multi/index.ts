// G3. multi-gen ×3: три независимых вызова (t + фикс. инструкция). Прошлые драфты не передаём.
// Каждый вызов — cleanPrompt + инструкция слота; withRetry внутри chatTemp (chatWithFallback).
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
  const drafts: Draft[] = [];
  for (const slot of DRAFT_SLOTS) {
    const llm = await withRetry(() => chatTemp(messages(cleanPrompt, slot.instruction), slot.temperature), {
      attempts: 3,
      backoffMs: 1500,
    });
    drafts.push({
      label: slot.label,
      text: llm.text.trim(),
      temperature: slot.temperature,
      instruction: slot.instruction,
    });
  }
  return drafts;
}