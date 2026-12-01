// Чистая валидация ответа модели для `audience`: emotion + fearType.
import { EMOTION_VALUES } from "../config";
import { FEAR_VALUES } from "./config";
import type { AudienceEmotion } from "../../lib/types";
import type { AudienceLLMAnswer, AudienceValidation } from "./types";

const FEAR_ALLOWED = new Set<number>(FEAR_VALUES);
const EMOTION_ALLOWED = new Set<string>(EMOTION_VALUES);

export function validateAudienceAnswer(answer: unknown): AudienceValidation {
  if (typeof answer !== "object" || answer === null) return { ok: false, error: "ответ не объект" };
  const a = answer as Partial<AudienceLLMAnswer>;

  const emotion = a.emotion;
  if (typeof emotion !== "string" || !EMOTION_ALLOWED.has(emotion)) {
    return { ok: false, error: `emotion вне списка (${String(emotion)})` };
  }

  const raw = a.fearType;
  if (raw === null || raw === undefined) return { ok: true, value: { emotion: emotion as AudienceEmotion, fearType: null } };
  if (typeof raw !== "number" || !Number.isInteger(raw)) return { ok: false, error: `fearType не целое (${String(raw)})` };
  if (!FEAR_ALLOWED.has(raw)) return { ok: false, error: `fearType вне 1..7 (${raw})` };
  return { ok: true, value: { emotion: emotion as AudienceEmotion, fearType: raw } };
}