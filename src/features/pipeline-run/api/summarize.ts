// Клиентский вызов summary (микро-модель на бэкенде). Кэш по тексту — без повторных запросов.
const cache = new Map<string, string>();

export async function summarize(text: string): Promise<string> {
  const key = text.slice(0, 240);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  try {
    const res = await fetch("/api/summarize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    const json = (await res.json()) as { summary?: string };
    const s = json.summary ?? "";
    cache.set(key, s);
    return s;
  } catch {
    return "";
  }
}