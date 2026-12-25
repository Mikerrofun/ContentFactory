// POST /api/summarize — микро-summary текста для фронта (блок Judge).
// Фича фронта: самодостаточна, НЕ входит в основную систему (реестр моделей/генерацию).
// Модель и провайдер прибиты здесь (хардкод): GLM-5.3-flash на wafer/us → pareto-inference/nvfp4.
// В БД ничего не пишет — чистый stateless-вызов LLM через общий SSE-транспорт.
import { chatText } from "@/shared/lib/llm";
import { requireDevSession } from "@/shared/lib/auth/server";

const MODEL = "z-ai/glm-5.3-flash";
const PROVIDER = { order: ["wafer/us", "pareto-inference/nvfp4"], allow_fallbacks: false };
const MAX_INPUT_CHARS = 6000;
const MAX_TOKENS = 200;
const TIMEOUT_MS = 30000;

const SYSTEM_PROMPT =
  "Ты — редактор. Сожми объяснение в 1–2 коротких предложения по-русски. Только суть, без воды, оценок и повторов.";

export async function POST(req: Request) {
  const denied = await requireDevSession();
  if (denied) return denied;
  let text = "";
  try {
    const body = (await req.json()) as { text?: string };
    text = typeof body.text === "string" ? body.text : "";
  } catch {
    return Response.json({ summary: "" });
  }
  if (!text.trim()) return Response.json({ summary: "" });

  if (!process.env.OPENROUTER_API_KEY) return Response.json({ summary: "" });

  try {
    const res = await chatText(
      [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: text.slice(0, MAX_INPUT_CHARS) },
      ],
      {
        model: MODEL,
        temperature: 0,
        maxTokens: MAX_TOKENS,
        provider: PROVIDER,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ttftTimeoutMs: TIMEOUT_MS,
        idleTimeoutMs: TIMEOUT_MS,
      },
    );
    return Response.json({ summary: res.text.trim() });
  } catch {
    return Response.json({ summary: "" });
  }
}
