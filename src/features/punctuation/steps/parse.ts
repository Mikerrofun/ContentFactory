// Шаг 4a: извлечение JSON из ответа LLM и строгая zod-валидация схемы { edits: [...] }.
import { z } from "zod";
import { extractJsonObject } from "@/shared/lib/extract-json";
import type { RawLlmPunctuationEdit } from "../types/punctuation.types";

const RawEditSchema = z.object({
  paragraph: z.string().trim().min(1),
  find: z.string().min(1),
  category: z.enum(["punctuation", "orthography"]),
  reason: z.string().trim().min(1),
  replace: z.string(),
});

const PunctuationResponseSchema = z.object({
  edits: z.array(RawEditSchema),
});

export type ParsePunctuationResult =
  | { ok: true; edits: RawLlmPunctuationEdit[] }
  | { ok: false; error: string };

export function parsePunctuationResponse(raw: string): ParsePunctuationResult {
  const jsonText = extractJsonObject(raw);
  if (!jsonText) {
    return { ok: false, error: "в ответе модели не найден JSON-объект" };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(jsonText);
  } catch (e) {
    return { ok: false, error: `невалидный JSON: ${(e as Error).message}` };
  }

  const validated = PunctuationResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    const issue = validated.error.issues[0];
    const path = issue?.path?.join(".") || "root";
    return { ok: false, error: `ошибка схемы (${path}): ${issue?.message ?? "неизвестно"}` };
  }

  return { ok: true, edits: validated.data.edits };
}
