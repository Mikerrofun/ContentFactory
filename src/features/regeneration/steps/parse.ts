// Парсинг XML-выхода перегенератора: строго один тег <regenerated_post>...</regenerated_post>.

export type ParseRegeneratedResult =
  | { ok: true; text: string }
  | { ok: false; error: string };

const REGENERATED_POST_RE = /<regenerated_post>([\s\S]*?)<\/regenerated_post>/i;

export function parseRegeneratedPost(raw: string): ParseRegeneratedResult {
  const match = raw.match(REGENERATED_POST_RE);
  if (!match) {
    return {
      ok: false,
      error: "ответ модели не содержит тег <regenerated_post>...</regenerated_post>",
    };
  }
  const text = match[1].trim();
  if (!text) {
    return {
      ok: false,
      error: "тег <regenerated_post> пуст — верни полный текст поста внутри тега",
    };
  }
  return { ok: true, text };
}
