// Общая нормализация числовых токенов (используется в cleaner/guard.ts и regeneration/steps/guard.ts).

// Вырезаем URL/ссылки и [ID]-теги блоков перед подсчётом цифр и числовых токенов,
// чтобы удаление ссылок (vk.com/wall60384901_6425) и тегов [CASE_0001] не вызывало ложных срабатываний.
export function stripNoisyDigitSources(s: string): string {
  return s
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\b(?:vk\.com|t\.me|telegram\.me|youtu\.be|youtube\.com|clck\.ru)\/\S+/gi, " ")
    .replace(/\b[a-z0-9а-яё-]+(?:\.[a-z0-9а-яё-]+)*\.[a-zа-яё]{2,}\/\S+/gi, " ")
    .replace(/\[[A-Z]+[-_]\d+\]/g, " ");
}

// Числовые токены: «200 000», «1 640 453», «5-7», «2,5» — склеиваем только разряды тысяч
// через горизонтальные пробелы ([ \t\u00A0]), чтобы независимые числа («2020\n2021», «в 2020 300»)
// не сливались в один токен.
export function numberTokens(s: string): Set<string> {
  const out = new Set<string>();
  const re = /\d{1,3}(?:[ \t\u00A0]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g;
  for (const m of stripNoisyDigitSources(s).matchAll(re)) {
    const tok = m[0].replace(/[ \t\u00A0]/g, "").replace(",", ".");
    if (tok) out.add(tok);
  }
  return out;
}
