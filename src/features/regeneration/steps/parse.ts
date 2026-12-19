// Парсинг XML-выхода перегенератора: строго один тег <regenerated_post>...</regenerated_post>.

export type ParseRegeneratedResult =
  | { ok: true; text: string }
  | { ok: false; error: string };

const REGENERATED_POST_RE = /<regenerated_post>([\s\S]*?)<\/regenerated_post>/gi;

export function parseRegeneratedPost(raw: string): ParseRegeneratedResult {
  const matches = [...raw.matchAll(REGENERATED_POST_RE)];
  if (matches.length === 0) {
    return {
      ok: false,
      error: "ответ модели не содержит тег <regenerated_post>...</regenerated_post>",
    };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      error: `ответ модели содержит несколько тегов <regenerated_post> (${matches.length}) — верни строго один тег`,
    };
  }
  const text = matches[0][1].trim();
  if (!text) {
    return {
      ok: false,
      error: "тег <regenerated_post> пуст — верни полный текст поста внутри тега",
    };
  }
  return { ok: true, text };
}
