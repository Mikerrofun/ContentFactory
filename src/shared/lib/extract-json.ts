// Достаёт первый СБАЛАНСИРОВАННЫЙ JSON-объект из ответа модели: снимает markdown-фенсы
// и считает скобки с учётом строк/экранирования. Общий для judge и аналитика валидации —
// не дублировать по шагам.
export function extractJsonObject(raw: string): string | null {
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