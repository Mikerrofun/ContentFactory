// Шаг 8. Assemble — роли + мягкий per-type cap, атомарный бюджет 50k, слабые блоки отбрасываем целиком.
import { encodingForModel } from "js-tiktoken";
import { ANCHOR_MARKERS } from "@/shared/config/prompt-format.config";
import { BUDGET_TOKENS, SPICE_CAPS, TOKENIZER_MODEL } from "../../config/retrieval.config";
import { ROLE_PRIORITY } from "../../config/roles.config";
import type {
  AnchorProfile,
  BundleResult,
  ChunkType,
  Composition,
  ContextChunk,
  Counters,
  Role,
  ScoredChunk,
} from "../../types/retrieval.types";
import { SECTION_HEADERS, SWIPE_HEADER } from "./assemble.config";

interface Unit {
  id: string;
  type: ChunkType | "anchor";
  role: Role;
  score: number;
  chunk?: ScoredChunk;
}

export interface AssembleParams {
  profile: AnchorProfile;
  donors: ScoredChunk[]; // ядро (knowledge/case)
  spices: ScoredChunk[]; // best/swipe/fact/audience
  counters: Omit<Counters, "context">;
}

// Роль по типу специи (case → donor, как ядро).
const ROLE_BY_TYPE: Record<ChunkType, Role> = {
  knowledge: "donor",
  case: "donor",
  best: "best",
  swipe: "swipe",
  fact: "fact",
  audience: "audience",
};

function buildUnits(params: AssembleParams): Unit[] {
  const { profile, donors, spices } = params;
  const units: Unit[] = [{ id: profile.id, type: "anchor", role: "anchor", score: 1 }];
  for (const d of donors) units.push({ id: d.id, type: d.type, role: ROLE_BY_TYPE[d.type], score: d.score, chunk: d });
  for (const s of spices) units.push({ id: s.id, type: s.type, role: ROLE_BY_TYPE[s.type], score: s.score, chunk: s });
  // Приоритет роли → убывание скора.
  units.sort((a, b) => ROLE_PRIORITY[a.role] - ROLE_PRIORITY[b.role] || b.score - a.score);
  return units;
}

function renderSwipe(c: ScoredChunk): string {
  const structure = c.structure?.length ? c.structure.join(" → ") : "—";
  const patterns = c.patternsToBorrow?.length ? c.patternsToBorrow.join("; ") : "—";
  const doNot = c.doNotCopy?.length ? c.doNotCopy.join("; ") : "—";
  return [
    `${SWIPE_HEADER} [${c.id}]`,
    `Структура: ${structure}`,
    `Приёмы: ${patterns}`,
    `Не копировать: ${doNot}`,
    "",
    "Пример (чужой пост — только как образец механики):",
    c.text,
  ].join("\n");
}

function renderFact(c: ScoredChunk): string {
  const lines = [`${SECTION_HEADERS.fact} [${c.id}]`, c.text];
  if (c.allowedContext) lines.push(`Можно: ${c.allowedContext}`);
  if (c.forbidden?.length) lines.push(`Нельзя: ${c.forbidden.join("; ")}`);
  return lines.join("\n");
}

// Нормализация текста якоря (п.5): склеить дословно повторяющиеся абзацы внутри
// самого якоря и обрезать обрывки предложений с краёв. Без переписывания и без
// потери уникальной фактуры: абзац выкидываем только при точном повторе.
export function normalizeAnchorText(text: string): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of text.split(/\n\s*\n/)) {
    const p = raw.trim();
    if (!p) continue;
    const key = p.replace(/\s+/g, " ").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(p);
  }
  let out = kept.join("\n\n");
  // Обрывки с краёв: начало/конец, обрезанные посреди предложения (строчная буква
  // на стыке с краем) — срезаем до первого/последнего завершённого предложения.
  // Если завершённых предложений нет — текст не трогаем.
  const firstSentenceEnd = out.search(/[.!?…]\s/);
  if (firstSentenceEnd > 0 && /^[a-zа-яё]/.test(out)) {
    out = out.slice(firstSentenceEnd + 2).trim();
  }
  const lastSentenceEnd = Math.max(out.lastIndexOf(". "), out.lastIndexOf("! "), out.lastIndexOf("? "));
  if (lastSentenceEnd > 0 && /[a-zа-яё]$/.test(out.trim())) {
    out = out.slice(0, lastSentenceEnd + 1).trim();
  }
  return out;
}

function renderUnit(unit: Unit, profile: AnchorProfile): string {
  if (unit.role === "anchor") {
    return [
      SECTION_HEADERS.anchor,
      ANCHOR_MARKERS.start,
      normalizeAnchorText(profile.text),
      ANCHOR_MARKERS.end,
    ].join("\n");
  }
  const c = unit.chunk;
  if (!c) return "";
  switch (unit.role) {
    case "swipe":
      return renderSwipe(c);
    case "fact":
      return renderFact(c);
    case "audience":
      return `${SECTION_HEADERS.audience} [${c.id}]\n- ${c.phrase ?? c.text}`;
    case "best":
      return `${SECTION_HEADERS.best} [${c.id}]\n${c.text}`;
    case "donor":
      return `${SECTION_HEADERS.donor} [${c.id}]\n${c.text}`;
    default:
      return c.text;
  }
}

function emptyComposition(): Composition {
  return { anchor: 0, knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 };
}

export function assembleBundle(params: AssembleParams): Omit<BundleResult, "proxy"> {
  const enc = encodingForModel(TOKENIZER_MODEL as Parameters<typeof encodingForModel>[0]);
  const units = buildUnits(params);

  const seen = new Set<string>();
  const capCount: Record<string, number> = { best: 0, swipe: 0, fact: 0, audience: 0 };
  const composition = emptyComposition();
  const chunks: ContextChunk[] = [];
  const sections: string[] = [];
  let used = 0;
  let truncated = false;

  for (const unit of units) {
    if (seen.has(unit.id)) continue;
    const section = renderUnit(unit, params.profile);
    if (!section) continue;

    // Мягкий per-type cap (страховочный верхний предел для специй).
    if (unit.role in capCount) {
      const cap = SPICE_CAPS[unit.role as keyof typeof SPICE_CAPS];
      if (capCount[unit.role] >= cap) continue;
    }

    const tokens = enc.encode(section).length;

    // Якорь — обязателен; остальное атомарно: не влезает → отбрасываем целиком.
    if (unit.role !== "anchor" && used + tokens > BUDGET_TOKENS) {
      truncated = true;
      continue;
    }

    seen.add(unit.id);
    if (unit.role in capCount) capCount[unit.role] += 1;
    used += tokens;
    sections.push(section);
    composition[unit.type] += 1;
    chunks.push({ id: unit.id, type: unit.type, role: unit.role, score: unit.score });
  }

  // Стабильный порядок секций как в chunks[] (по приоритету ролей).
  const context = sections.join("\n\n");
  const counters: Counters = { ...params.counters, context: chunks.length };

  return {
    context,
    chunks,
    composition,
    counters,
    truncated,
    anchor: { id: params.profile.id, profile: params.profile },
  };
}