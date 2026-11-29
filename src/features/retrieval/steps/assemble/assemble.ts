// Шаг 7. Assemble — 5 слотов + гард, бюджет 15k, слабые блоки отбрасываем целиком.
import { encodingForModel } from "js-tiktoken";
import { BUDGET_TOKENS, TOKENIZER_MODEL } from "../../config/retrieval.config";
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
  donors: ScoredChunk[];
  caseProofIds: string[];
  spices: ScoredChunk[];
  counters: Omit<Counters, "context">;
}

const ROLE_BY_SPICE: Record<string, Role> = {
  best: "best",
  swipe: "swipe",
  fact: "fact",
  audience: "audience",
};

function buildUnits(params: AssembleParams): Unit[] {
  const { profile, donors, caseProofIds, spices } = params;
  const proof = new Set(caseProofIds);
  const units: Unit[] = [
    { id: profile.id, type: "anchor", role: "anchor", score: 1 },
  ];
  for (const d of donors) {
    // Роль по типу: knowledge → donor (высоко), case → case_proof (низко, исчерпываемое).
    const role: Role = d.type === "case" ? "case_proof" : "donor";
    units.push({ id: d.id, type: d.type, role, score: d.score, chunk: d });
  }
  for (const s of spices) {
    units.push({ id: s.id, type: s.type, role: ROLE_BY_SPICE[s.type] ?? "fact", score: s.score, chunk: s });
  }
  // Приоритет роли → case_proof-доказательства вперёд → убывание скора.
  const proofRank = (u: Unit) => (u.role === "case_proof" && proof.has(u.id) ? 0 : 1);
  units.sort(
    (a, b) =>
      ROLE_PRIORITY[a.role] - ROLE_PRIORITY[b.role] ||
      proofRank(a) - proofRank(b) ||
      b.score - a.score,
  );
  return units;
}

function renderSwipe(c: ScoredChunk): string {
  const structure = c.structure?.length ? c.structure.join(" → ") : "—";
  const patterns = c.patternsToBorrow?.length ? c.patternsToBorrow.join("; ") : "—";
  const doNot = c.doNotCopy?.length ? c.doNotCopy.join("; ") : "—";
  return [
    SWIPE_HEADER,
    `Структура: ${structure}`,
    `Приёмы: ${patterns}`,
    `Не копировать: ${doNot}`,
    "",
    "Пример (чужой пост — только как образец механики):",
    c.text,
  ].join("\n");
}

function renderFact(c: ScoredChunk): string {
  const lines = [SECTION_HEADERS.fact, c.text];
  if (c.allowedContext) lines.push(`Можно: ${c.allowedContext}`);
  if (c.forbidden?.length) lines.push(`Нельзя: ${c.forbidden.join("; ")}`);
  return lines.join("\n");
}

function renderUnit(unit: Unit, profile: AnchorProfile): string {
  if (unit.role === "anchor") return `${SECTION_HEADERS.anchor}\n${profile.text}`;
  const c = unit.chunk;
  if (!c) return "";
  switch (unit.role) {
    case "swipe":
      return renderSwipe(c);
    case "fact":
      return renderFact(c);
    case "audience":
      return `${SECTION_HEADERS.audience}\n- ${c.phrase ?? c.text}`;
    case "best":
      return `${SECTION_HEADERS.best}\n${c.text}`;
    case "case_proof":
      return `${SECTION_HEADERS.case_proof}\n${c.text}`;
    case "donor":
      return `${SECTION_HEADERS.donor}\n${c.text}`;
    default:
      return c.text;
  }
}

function emptyComposition(): Composition {
  return { anchor: 0, knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 };
}

export function assembleBundle(params: AssembleParams): BundleResult {
  const enc = encodingForModel(TOKENIZER_MODEL as Parameters<typeof encodingForModel>[0]);
  const units = buildUnits(params);

  const seen = new Set<string>();
  const composition = emptyComposition();
  const chunks: ContextChunk[] = [];
  const sections: string[] = [];
  let used = 0;
  let truncated = false;

  for (const unit of units) {
    if (seen.has(unit.id)) continue;
    const section = renderUnit(unit, params.profile);
    if (!section) continue;
    const tokens = enc.encode(section).length;

    // Якорь — обязателен; остальное атомарно: не влезает → отбрасываем целиком.
    if (unit.role !== "anchor" && used + tokens > BUDGET_TOKENS) {
      truncated = true;
      continue;
    }

    seen.add(unit.id);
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