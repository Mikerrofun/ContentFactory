// POST /api/compare — AI-разбор двух прогонов (GLM 5.3 Flash, OpenRouter).
// Фича фронта: самодостаточна, НЕ входит в основную систему (реестр моделей/генерацию).
// В БД ничего не пишет — чистый stateless-вызов LLM. На вход — два id прогонов;
// сервер сам собирает полные дампы из БД (как «копировать карточку») и сравнивает.
import { getRunFromDb, serializeRunForCompare } from "@/features/pipeline-run/server/run-from-db";

const MODEL = "z-ai/glm-5.3-flash";
// allow_fallbacks: true — вызов тяжёлый, при недоступности wafer/us и relace/fp4
// OpenRouter переключается на другие провайдеры той же модели, а не падает.
const PROVIDER = { order: ["wafer/us", "relace/fp4"], allow_fallbacks: true };
const MAX_TOKENS = 2500;
const TIMEOUT_MS = 120_000;

const SYSTEM_PROMPT = [
  "Ты — старший редактор контент-завода. Тебе дают два прогона генерации поста (A и B):",
  "бандл контекста, eval-оценки, драфты, судья, заголовок, финальный текст, паспорт валидации.",
  "Сравни их по-русски, структурированно, по разделам:",
  "1. Что поменялось между прогонами (якорь, пиллар, бандл, драфты, судья, заголовок, текст).",
  "2. Что стало лучше, что хуже — по каждому существенному пункту.",
  "3. Оценка текстов: заголовок, тело, структура, голос, конкретика.",
  "4. Метрики: eval (coherence/coverage/legibility/noise/composite), валидация (вердикт, скоры чекеров), цена.",
  "5. Итог: какой прогон лучше и почему; что стоит поправить.",
  "Пиши по делу, без воды. Если данных по какому-то шагу нет — так и скажи.",
].join("\n");

interface OpenRouterChatResponse {
  choices?: Array<{ message?: { content?: string | null } }>;
}

export async function POST(req: Request) {
  let aId = "";
  let bId = "";
  try {
    const body = (await req.json()) as { aId?: unknown; bId?: unknown };
    aId = typeof body.aId === "string" ? body.aId.trim() : "";
    bId = typeof body.bId === "string" ? body.bId.trim() : "";
  } catch {
    return Response.json({ error: "Невалидный JSON в теле запроса" }, { status: 400 });
  }
  if (!aId || !bId) return Response.json({ error: "Нужны aId и bId" }, { status: 400 });
  if (aId === bId) return Response.json({ error: "Выбери два разных прогона" }, { status: 400 });

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return Response.json({ error: "OPENROUTER_API_KEY не задан" }, { status: 500 });

  let runA, runB;
  try {
    [runA, runB] = await Promise.all([getRunFromDb(aId), getRunFromDb(bId)]);
  } catch (e) {
    console.error("[api/compare]", e);
    return Response.json({ error: "БД недоступна" }, { status: 500 });
  }
  if (!runA || !runB) {
    return Response.json({ error: !runA ? `Прогон ${aId} не найден` : `Прогон ${bId} не найден` }, { status: 404 });
  }

  const baseUrl = process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1";
  const userContent = `=== ПРОГОН A (${runA.id}) ===\n${serializeRunForCompare(runA)}\n\n=== ПРОГОН B (${runB.id}) ===\n${serializeRunForCompare(runB)}`;

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userContent },
        ],
        temperature: 0,
        max_tokens: MAX_TOKENS,
        provider: PROVIDER,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return Response.json({ error: `GLM 5.3 ответил ${res.status}${detail ? `: ${detail.slice(0, 300)}` : ""}` }, { status: 502 });
    }
    const json = (await res.json()) as OpenRouterChatResponse;
    const comparison = json.choices?.[0]?.message?.content?.trim() ?? "";
    if (!comparison) return Response.json({ error: "GLM 5.3 вернул пустой ответ" }, { status: 502 });
    return Response.json({ comparison });
  } catch (e) {
    const msg = (e as Error).name === "TimeoutError" ? "GLM 5.3 не ответил за 120 с" : (e as Error).message;
    return Response.json({ error: msg }, { status: 502 });
  }
}
