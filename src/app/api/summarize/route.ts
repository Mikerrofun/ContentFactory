// POST /api/summarize — короткий summary текста (микро-модель, дешёвый primary).
// Тело: { text }. Ответ: { summary }. Ключ OpenRouter только на сервере.
import { chatWithFallback } from "@/features/generation/BodyGeneration/lib/llm";

export async function POST(req: Request) {
  let text = "";
  try {
    const body = (await req.json()) as { text?: string };
    text = typeof body.text === "string" ? body.text : "";
  } catch {
    return Response.json({ summary: "" });
  }
  if (!text.trim()) return Response.json({ summary: "" });

  try {
    const r = await chatWithFallback(
      [
        {
          role: "system",
          content:
            "Ты — редактор. Сожми объяснение в 1–2 коротких предложения по-русски. Только суть, без воды, оценок и повторов.",
        },
        { role: "user", content: text.slice(0, 6000) },
      ],
      { maxTokens: 200 },
    );
    return Response.json({ summary: r.text.trim() });
  } catch {
    return Response.json({ summary: "" });
  }
}