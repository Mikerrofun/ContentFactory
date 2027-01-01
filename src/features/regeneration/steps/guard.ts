// Pre-Flight Guards перегенерации: чистота формы, факт правки, коридор длины,
// мягкий Quote-Survival Guard и точечный Number-Lock при groundedness.
import { numberTokens } from "@/shared/lib/number-tokens";
import { parseParagraphLabel, splitParagraphs } from "@/features/validation/Validation/steps/analyst/metrics";
import type { SynthesizedIssue } from "@/features/validation/Validation/steps/synthesizer/types";
import {
  QUOTE_SURVIVAL_MIN_CHARS,
  QUOTE_SURVIVAL_MIN_CONTENT_TOKENS,
  QUOTE_SURVIVAL_MIN_WORDS,
  QUOTE_SURVIVAL_OVERLAP_THRESHOLD,
  REGENERATOR_MAX_LEN_DELTA,
} from "../config/regeneration.config";
import type {
  RegenerationContextKind,
  RegenerationGuardWarning,
} from "../types/regeneration.types";

export type RegenerationGuardResult =
  | { ok: true; warnings: RegenerationGuardWarning[] }
  | { ok: false; reason: string };

type GuardIssue = SynthesizedIssue & { id?: string };

const PARAGRAPH_PREFIX_RE = /^\s*\[P\d+\]/m;
const MARKDOWN_FENCE_RE = /```/;
const CHAT_INTRO_RE =
  /^\s*(?:вот\s+(?:исправленн|обновл[её]нн|переписанн|итогов|готов)|исправленн(?:ый|ая)\s+(?:текст|пост)|обновл[её]нн(?:ый|ая)\s+(?:текст|пост)|(?:конечно|хорошо|готово)\s*[,!:]\s*вот(?![а-яёa-z0-9]))/i;

const RUSSIAN_STOPWORDS = new Set([
  "и", "в", "во", "не", "что", "он", "на", "я", "с", "со", "как", "а", "то", "все", "она", "так",
  "его", "но", "да", "ты", "к", "у", "же", "вы", "за", "бы", "по", "только", "ее", "мне", "было",
  "вот", "от", "меня", "еще", "нет", "о", "из", "ему", "теперь", "когда", "даже", "ну", "вдруг",
  "ли", "если", "уже", "или", "ни", "быть", "был", "него", "до", "вас", "нибудь", "опять", "уж",
  "вам", "ведь", "там", "потом", "себя", "ничего", "ей", "может", "они", "тут", "где", "есть",
  "надо", "ней", "для", "мы", "тебя", "их", "чем", "была", "сам", "чтоб", "без", "будто", "чего",
  "раз", "тоже", "себе", "под", "будет", "тогда", "кто", "этот", "того", "потому", "этого",
  "какой", "совсем", "ним", "здесь", "этом", "один", "почти", "мой", "тем", "чтобы", "нее",
  "сейчас", "были", "куда", "зачем", "всех", "никогда", "можно", "при", "наконец", "два", "об",
  "другой", "хоть", "после", "над", "больше", "тот", "через", "эти", "нас", "про", "всего",
  "них", "какая", "много", "разве", "три", "эту", "моя", "впрочем", "хорошо", "свою", "этой",
  "перед", "иногда", "лучше", "чуть", "том", "нельзя", "такой", "им", "более", "всегда",
  "конечно", "всю", "между", "это", "или", "ещё",
]);

function normalizeForComparison(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
}

function normalizeQuoteText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[«»„“"'’‘`]/g, " ")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractSignificantTokens(text: string): string[] {
  const normalized = normalizeQuoteText(text);
  if (!normalized) return [];
  return normalized
    .split(" ")
    .filter((tok) => tok.length >= 3 && !RUSSIAN_STOPWORDS.has(tok));
}

function computeMaxParagraphOverlap(
  quoteTokens: readonly string[],
  paragraphTokenSets: readonly Set<string>[],
): number {
  const uniqueQuote = [...new Set(quoteTokens)];
  if (uniqueQuote.length < QUOTE_SURVIVAL_MIN_CONTENT_TOKENS) return 0;

  let maxOverlap = 0;
  for (const paraSet of paragraphTokenSets) {
    let matched = 0;
    for (const tok of uniqueQuote) {
      if (paraSet.has(tok)) matched += 1;
    }
    const overlap = matched / uniqueQuote.length;
    if (overlap > maxOverlap) maxOverlap = overlap;
  }
  return maxOverlap;
}

function buildCleanOldText(oldText: string, issues: readonly GuardIssue[]): string {
  const groundedIssues = issues.filter((i) => i.checkers.includes("groundedness"));
  const affectedParagraphs = new Set<number>();
  for (const issue of groundedIssues) {
    const idx = parseParagraphLabel(issue.paragraph);
    if (idx !== null) affectedParagraphs.add(idx);
  }

  const oldParagraphs = splitParagraphs(oldText);
  let cleanText = oldParagraphs
    .filter((_, zeroIdx) => !affectedParagraphs.has(zeroIdx + 1))
    .join("\n\n");

  // Дополнительно вырезаем проблемные цитаты, если номер абзаца у чекера слегка сместился.
  for (const issue of groundedIssues) {
    const quote = issue.quote.trim();
    if (quote && cleanText.includes(quote)) {
      cleanText = cleanText.replaceAll(quote, " ");
    }
  }
  return cleanText;
}

export function checkRegenerationGuards(params: {
  oldText: string;
  regeneratedText: string;
  issues: readonly GuardIssue[];
  hasGroundednessIssues: boolean;
  factContext: string | null;
  contextKind?: RegenerationContextKind;
}): RegenerationGuardResult {
  const { oldText, regeneratedText, issues, hasGroundednessIssues, factContext, contextKind } = params;
  const warnings: RegenerationGuardWarning[] = [];

  // 1. Чистота формы: без [P1]..[Pn], без markdown-фенсов и чат-вводок.
  if (PARAGRAPH_PREFIX_RE.test(regeneratedText)) {
    return {
      ok: false,
      reason: "в тексте остались технические префиксы абзацев [P1]..[Pn] — убери их полностью",
    };
  }
  if (MARKDOWN_FENCE_RE.test(regeneratedText)) {
    return {
      ok: false,
      reason: "внутри <regenerated_post> обнаружены markdown-фенсы (```) — верни чистый текст поста",
    };
  }
  if (CHAT_INTRO_RE.test(regeneratedText) && !CHAT_INTRO_RE.test(oldText)) {
    return {
      ok: false,
      reason: "внутри <regenerated_post> обнаружена чат-вводка («Вот исправленный текст:» и т.п.) — оставь только чистый пост",
    };
  }

  // 2. Факт правки: при серьёзных или подтверждённых замечаниях текст обязан измениться.
  const requiresEdit = issues.some((i) => i.severity !== "low" || i.agreedByBoth);
  if (requiresEdit && normalizeForComparison(regeneratedText) === normalizeForComparison(oldText)) {
    return {
      ok: false,
      reason: "текст не изменился несмотря на наличие обязательных замечаний (severity !== low или agreedByBoth === true)",
    };
  }

  // 3. Коридор длины: отклонение не превышает ±REGENERATOR_MAX_LEN_DELTA (±35%).
  if (oldText.length > 0) {
    const delta = Math.abs(regeneratedText.length - oldText.length) / oldText.length;
    if (delta > REGENERATOR_MAX_LEN_DELTA) {
      const pct = Math.round(delta * 100);
      const maxPct = Math.round(REGENERATOR_MAX_LEN_DELTA * 100);
      return {
        ok: false,
        reason: `длина текста отклонилась на ${pct}% (допустимо ±${maxPct}%, было ${oldText.length}, стало ${regeneratedText.length})`,
      };
    }
  }

  // 4. Мягкий Quote-Survival Guard:
  //    жёсткий блок — только дословное выживание длинной high-цитаты (>= 3 слов или >= 15 символов).
  //    Короткие high-цитаты, medium groundedness и высокий token-overlap идут в warnings без ложных падений.
  const normNewText = normalizeQuoteText(regeneratedText);
  const newParagraphTokenSets = splitParagraphs(regeneratedText).map(
    (p) => new Set(extractSignificantTokens(p)),
  );

  for (let idx = 0; idx < issues.length; idx += 1) {
    const issue = issues[idx];
    const issueId = issue.id ?? `F${idx + 1}`;
    const normQuote = normalizeQuoteText(issue.quote);
    if (!normQuote) continue;

    const words = normQuote.split(" ").filter(Boolean);
    const isLongQuote =
      words.length >= QUOTE_SURVIVAL_MIN_WORDS || normQuote.length >= QUOTE_SURVIVAL_MIN_CHARS;
    const exactSurvived = normNewText.includes(normQuote);
    const isGroundedness = issue.checkers.includes("groundedness");

    if (issue.severity === "high" && isLongQuote && exactSurvived) {
      return {
        ok: false,
        reason: `Quote-Survival (${issueId}, ${issue.paragraph}, high): проблемная цитата сохранилась дословно: «${issue.quote}». Убери или перепиши фрагмент без выдумки, сохранив живость и связность абзаца.`,
      };
    }

    if (issue.severity === "high" && !isLongQuote && exactSurvived) {
      warnings.push({
        kind: "short_high_quote_survived",
        id: issueId,
        paragraph: issue.paragraph,
        severity: issue.severity,
        quote: issue.quote,
        message: `короткая high-цитата (${issueId}, ${issue.paragraph}) сохранилась дословно: «${issue.quote}»`,
      });
      continue;
    }

    if (issue.severity === "medium" && isGroundedness && exactSurvived) {
      warnings.push({
        kind: "medium_groundedness_quote_survived",
        id: issueId,
        paragraph: issue.paragraph,
        severity: issue.severity,
        quote: issue.quote,
        message: `цитата medium groundedness (${issueId}, ${issue.paragraph}) сохранилась дословно: «${issue.quote}»`,
      });
      continue;
    }

    // Уровень Б: ловим косметические правки (как в P5 C11) по перекрытию значимых слов внутри абзаца.
    if (issue.severity === "high" || (issue.severity === "medium" && isGroundedness)) {
      const quoteTokens = extractSignificantTokens(issue.quote);
      const maxOverlap = computeMaxParagraphOverlap(quoteTokens, newParagraphTokenSets);
      if (maxOverlap >= QUOTE_SURVIVAL_OVERLAP_THRESHOLD) {
        const rounded = Number(maxOverlap.toFixed(2));
        warnings.push({
          kind: "high_token_overlap",
          id: issueId,
          paragraph: issue.paragraph,
          severity: issue.severity,
          quote: issue.quote,
          overlap: rounded,
          message: `высокое перекрытие значимых слов (${Math.round(rounded * 100)}%) для ${issue.severity}-замечания ${issueId} (${issue.paragraph}): «${issue.quote}»`,
        });
      }
    }
  }

  // 5. Точечный Number-Lock:
  //    при groundedness + полном бандле разрешаем только объединение бандла и чистых (не задетых) абзацев.
  const isFullBundle =
    contextKind !== undefined
      ? contextKind === "full" && Boolean(factContext?.trim())
      : Boolean(factContext?.trim());

  if (!hasGroundednessIssues) {
    const allowed = numberTokens(oldText);
    if (factContext) {
      for (const tok of numberTokens(factContext)) allowed.add(tok);
    }
    const invented: string[] = [];
    for (const tok of numberTokens(regeneratedText)) {
      if (!allowed.has(tok)) invented.push(tok);
    }
    if (invented.length > 0) {
      return {
        ok: false,
        reason: `Number-Lock: в тексте появились новые цифры, отсутствующие в исходнике и контексте: [${invented.join(", ")}]`,
      };
    }
  } else if (isFullBundle && factContext) {
    const cleanOldText = buildCleanOldText(oldText, issues);
    const allowed = numberTokens(factContext);
    for (const tok of numberTokens(cleanOldText)) allowed.add(tok);

    const invented: string[] = [];
    for (const tok of numberTokens(regeneratedText)) {
      if (!allowed.has(tok)) invented.push(tok);
    }
    if (invented.length > 0) {
      return {
        ok: false,
        reason: `Number-Lock (groundedness): в тексте появились цифры, отсутствующие в бандле и чистых абзацах: [${invented.join(", ")}]`,
      };
    }
  } else {
    console.warn(
      "[regeneration] Number-Lock отключён: есть замечания groundedness, но полный бандл недоступен",
    );
  }

  return { ok: true, warnings };
}
