// Парсинг XML-выхода перегенератора: <fixes>...</fixes> (JSON-массив) + <regenerated_post>...</regenerated_post>.
import { REGENERATION_FIX_ACTIONS } from "../config/regeneration.config";
import type {
  PreparedRegenerationIssue,
  RegenerationFixAction,
  RegenerationFixItem,
} from "../types/regeneration.types";

export type ParseRegeneratedResult =
  | { ok: true; text: string }
  | { ok: false; error: string };

export type ParseRegenerationOutputResult =
  | { ok: true; text: string; fixes: RegenerationFixItem[]; warnings: string[] }
  | { ok: false; error: string };

const REGENERATED_POST_RE = /<regenerated_post>([\s\S]*?)<\/regenerated_post>/gi;
const FIXES_BLOCK_RE = /<fixes>([\s\S]*?)<\/fixes>/gi;
const FIXES_TAG_LEAK_RE = /<\/?fixes>/i;
const OUTER_JSON_FENCE_RE = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;

const VALID_ACTIONS = new Set<string>(REGENERATION_FIX_ACTIONS);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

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
  if (FIXES_TAG_LEAK_RE.test(text)) {
    return {
      ok: false,
      error: "тег <fixes> оказался внутри <regenerated_post> — вынеси <fixes> отдельным блоком перед постом",
    };
  }
  return { ok: true, text };
}

export function parseRegenerationOutput(
  raw: string,
  expectedIssues: readonly PreparedRegenerationIssue[],
): ParseRegenerationOutputResult {
  const postResult = parseRegeneratedPost(raw);
  if (!postResult.ok) return postResult;

  // Извлекаем <fixes> строго отдельно от <regenerated_post>, чтобы отчёт никогда не попал в текст поста.
  const fixesMatches = [...raw.matchAll(FIXES_BLOCK_RE)];
  if (fixesMatches.length === 0) {
    return {
      ok: false,
      error: "ответ модели не содержит тег <fixes>...</fixes> со списком отработанных замечаний",
    };
  }
  if (fixesMatches.length > 1) {
    return {
      ok: false,
      error: `ответ модели содержит несколько тегов <fixes> (${fixesMatches.length}) — верни строго один блок`,
    };
  }

  let rawFixes = fixesMatches[0][1].trim();
  const fenceMatch = rawFixes.match(OUTER_JSON_FENCE_RE);
  if (fenceMatch) rawFixes = fenceMatch[1].trim();

  if (!rawFixes) {
    return {
      ok: false,
      error: "блок <fixes> пуст — верни JSON-массив правок по замечаниям",
    };
  }

  let parsedFixes: unknown;
  try {
    parsedFixes = JSON.parse(rawFixes);
  } catch {
    return {
      ok: false,
      error: "блок <fixes> не является валидным JSON-массивом",
    };
  }
  if (!Array.isArray(parsedFixes)) {
    return {
      ok: false,
      error: "блок <fixes> должен быть JSON-массивом объектов",
    };
  }

  const issueByLowerId = new Map<string, PreparedRegenerationIssue>();
  for (const issue of expectedIssues) {
    issueByLowerId.set(issue.id.toLowerCase(), issue);
  }

  const warnings: string[] = [];
  const fixes: RegenerationFixItem[] = [];
  const seenCanonicalIds = new Set<string>();

  for (let idx = 0; idx < parsedFixes.length; idx += 1) {
    const entry = parsedFixes[idx];
    if (!isRecord(entry)) {
      warnings.push(`<fixes>[${idx}]: ожидался объект, элемент пропущен`);
      continue;
    }

    const rawId = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!rawId) {
      warnings.push(`<fixes>[${idx}]: пустой id, элемент пропущен`);
      continue;
    }

    const matchedIssue = issueByLowerId.get(rawId.toLowerCase());
    if (!matchedIssue) {
      warnings.push(`<fixes>[${idx}]: неизвестный id «${rawId}», элемент пропущен`);
      continue;
    }

    if (seenCanonicalIds.has(matchedIssue.id)) {
      warnings.push(`<fixes>[${idx}]: дубликат id «${matchedIssue.id}», повтор пропущен`);
      continue;
    }

    const rawAction = typeof entry.action === "string" ? entry.action.trim().toLowerCase() : "";
    if (!VALID_ACTIONS.has(rawAction)) {
      if (matchedIssue.severity === "high") {
        warnings.push(
          `<fixes>[${idx}] (${matchedIssue.id}, high): недопустимый action «${rawAction || "—"}»`,
        );
        // Не помечаем high-пункт закрытым — ниже сработает жёсткий retry.
        continue;
      }
      warnings.push(
        `<fixes>[${idx}] (${matchedIssue.id}, ${matchedIssue.severity}): недопустимый action «${rawAction || "—"}», элемент пропущен`,
      );
      continue;
    }

    const note = typeof entry.note === "string" ? entry.note.trim() : "";
    if (!note) {
      warnings.push(`<fixes>[${idx}] (${matchedIssue.id}): пустой note`);
    }

    const rawClaimId = typeof entry.claimId === "string" ? entry.claimId.trim() : "";
    const claimId = matchedIssue.claimId ?? (rawClaimId || undefined);

    const normalizedItem: RegenerationFixItem = {
      id: matchedIssue.id,
      ...(claimId ? { claimId } : {}),
      paragraph: matchedIssue.paragraph,
      severity: matchedIssue.severity,
      action: rawAction as RegenerationFixAction,
      note,
    };
    seenCanonicalIds.add(matchedIssue.id);
    fixes.push(normalizedItem);
  }

  // Жёсткий retry только при пропуске обязательного high-пункта (Вариант А не замыкаем на medium/low).
  const missingHigh = expectedIssues.filter(
    (issue) => issue.severity === "high" && !seenCanonicalIds.has(issue.id),
  );
  if (missingHigh.length > 0) {
    const labels = missingHigh.map((i) => `${i.id} (${i.paragraph})`).join(", ");
    return {
      ok: false,
      error: `в блоке <fixes> пропущены или некорректно заполнены обязательные high-замечания: ${labels}`,
    };
  }

  const missingNonHigh = expectedIssues.filter(
    (issue) => issue.severity !== "high" && !seenCanonicalIds.has(issue.id),
  );
  for (const issue of missingNonHigh) {
    warnings.push(
      `в <fixes> пропущено ${issue.severity}-замечание ${issue.id} (${issue.paragraph})`,
    );
  }

  return { ok: true, text: postResult.text, fixes, warnings };
}
