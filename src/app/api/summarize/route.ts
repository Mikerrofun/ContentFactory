// POST /api/summarize — микро-summary текста для фронта (блок Judge).
// Фича фронта: самодостаточна, НЕ входит в основную систему (реестр моделей/генерацию).
// Модель и провайдер прибиты здесь (хардкод): GLM-5.3-flash на wafer/us → relace/fp4.
// В БД ничего не пишет — чистый stateless-вызов LLM.
const MODEL = "z-ai/glm-5.3-flash";
const PROVIDER = { order: ["wafer/us", "relace/fp4"], allow_fallbacks: false };
const MAX_INPUT_CHARS = 6000;
const MAX_TOKENS = 200;
const TIMEOUT_MS = 30000;

const SYSTEM_PROMPT =
  "Ты — редактор. Сожми объяснение в 1–2 коротких предложения по-русски. Только суть, без воды, оценок и повторов.";

interface OpenRouterChatResponse {
  choices?: Array<{ message?: { content?: string | null } }>;
}

export async function POST(req: Request) {
  let text = "";
  try {
    const body = (await req.json()) as { text?: string };
    text = typeof body.text === "string" ? body.text : "";
  } catch {
    return Response.json({ summary: "" });
  }
  if (!text.trim()) return Response.json({ summary: "" });

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return Response.json({ summary: "" });

  const baseUrl = process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1";
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: text.slice(0, MAX_INPUT_CHARS) },
        ],
        temperature: 0,
        max_tokens: MAX_TOKENS,
        provider: PROVIDER,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return Response.json({ summary: "" });
    const json = (await res.json()) as OpenRouterChatResponse;
    const summary = json.choices?.[0]?.message?.content?.trim() ?? "";
    return Response.json({ summary });
  } catch {
    return Response.json({ summary: "" });
  }
}
