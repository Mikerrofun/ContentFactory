// Универсальный батч BEST: паспорта чанков из БД (таблица Chunk) -> BestPassport.
// Источник — только БД; файлы data/chunks в рантайме не читаются.
// Запуск:
//   npx tsx src/features/validation/scripts/describe-best.ts                # все отсутствующие/протухшие
//   npx tsx src/features/validation/scripts/describe-best.ts BEST-0002        # один по ID
//   npx tsx src/features/validation/scripts/describe-best.ts BEST-0001..BEST-0010
//   npx tsx src/features/validation/scripts/describe-best.ts --ids=BEST-0001,BEST-0005
//   ... BEST-0003 --force      # переописать даже при совпадающем inputHash
//   ... BEST-0004 --print      # дополнительно напечатать JSON паспорта
//   ... --limit=N              # обработать не более N (успех+падение; актуально без ID)
// Падение одного чанка логируется и пропускается, батч продолжается. Проход последовательный.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { prisma } from "@/db/prisma";
import { chatWithFallback } from "@/features/generation/BodyGeneration/lib/llm";
import { ANALYST_MAX_TOKENS, ANALYST_STEP_TIMEOUT_MS } from "../Validation/config/validation.config";
import { analyzeText } from "../Validation/steps/analyst";
import { inputHash, upsertBestPassport } from "../lib/persist-validation";
import { MARKER_REFERENCES } from "@/scripts/chunking/best/llm-validating/config";
import { BODY_MARKER_RE } from "@/scripts/chunking/best/config";
import { buildMarkerRules } from "@/scripts/chunking/lib/markers/regex-markers";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";

const PILLARS: Pillar[] = ["PROOF", "METHOD", "TRUST", "HUMAN"];

function bestBody(chunkText: string): string {
  const lines = chunkText.split("\n");
  const idx = lines.findIndex((l) => BODY_MARKER_RE.test(l.trim()));
  if (idx === -1) return chunkText.trim();
  return lines.slice(idx + 1).join("\n").trim();
}

function pickPillar(raw: unknown): Pillar | null {
  if (Array.isArray(raw)) {
    const hit = raw.find((v): v is Pillar => typeof v === "string" && PILLARS.includes(v as Pillar));
    if (hit) return hit;
    const first = raw.find((v) => typeof v === "string");
    return first ? (first as Pillar) : null;
  }
  if (typeof raw === "string" && PILLARS.includes(raw as Pillar)) return raw as Pillar;
  return null;
}

// Развёрнуть аргументы выбора в явный список id (null = все отсутствующие/протухшие).
function expandRange(lo: string, hi: string): string[] | null {
  const mLo = /^(BEST-)(\d+)$/.exec(lo);
  const mHi = /^(BEST-)(\d+)$/.exec(hi);
  if (!mLo || !mHi) return null;
  const a = Number(mLo[2]);
  const b = Number(mHi[2]);
  if (!Number.isInteger(a) || !Number.isInteger(b) || a > b) return null;
  return Array.from({ length: b - a + 1 }, (_, i) => `BEST-${String(a + i).padStart(4, "0")}`);
}

interface Selection {
  explicitIds: string[] | null;
  force: boolean;
  print: boolean;
  limit: number;
}

function parseSelection(argv: string[]): Selection {
  const idsArg = argv.find((a) => a.startsWith("--ids="));
  const positional = argv.filter((a) => !a.startsWith("--"));
  const expanded = positional.flatMap((tok) => {
    const parts = tok.split("..");
    if (parts.length === 2) {
      const range = expandRange(parts[0], parts[1]);
      if (!range) throw new Error(`Неверный диапазон: ${tok} (ожидается BEST-0001..BEST-0010)`);
      return range;
    }
    return [tok];
  });
  const fromFlag = idsArg ? idsArg.slice("--ids=".length).split(",").map((x) => x.trim()).filter(Boolean) : [];
  const explicit = [...expanded, ...fromFlag];
  // Дeduп с сохранением порядка.
  const deduped = [...new Set(explicit)];
  const limitArg = argv.find((a) => a.startsWith("--limit="));
  const parsedLimit = limitArg ? Number(limitArg.slice("--limit=".length)) : Number.POSITIVE_INFINITY;
  return {
    explicitIds: deduped.length ? deduped : null,
    force: argv.includes("--force"),
    print: argv.includes("--print"),
    limit: Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : Number.POSITIVE_INFINITY,
  };
}

async function main() {
  const sel = parseSelection(process.argv.slice(2));
  const dicts = {
    fear: readFileSync(MARKER_REFERENCES.fear, "utf8"),
    bio: readFileSync(MARKER_REFERENCES.bio, "utf8"),
    emotional: readFileSync(MARKER_REFERENCES.emotional, "utf8"),
    anti: readFileSync(MARKER_REFERENCES.anti, "utf8"),
  };
  const rules = buildMarkerRules(dicts);

  const chunks = await prisma.chunk.findMany({
    where: sel.explicitIds ? { type: "best", id: { in: sel.explicitIds } } : { type: "best" },
    orderBy: { id: "asc" },
    select: { id: true, text: true, pillar: true, format: true, topic: true, bestPassport: { select: { inputHash: true } } },
  });
  const byId = new Map(chunks.map((c) => [c.id, c]));
  if (sel.explicitIds) {
    const missing = sel.explicitIds.filter((id) => !byId.has(id));
    if (missing.length) console.error(`[describe-best] не найдены в БД: ${missing.join(", ")}`);
  }
  const ordered = sel.explicitIds ? sel.explicitIds.map((id) => byId.get(id)).filter((c): c is NonNullable<typeof c> => Boolean(c)) : chunks;
  console.log(`[describe-best] выбрано чанков: ${ordered.length}${sel.explicitIds ? ` (явно: ${sel.explicitIds.join(",")})` : ""} force=${sel.force}`);

  let done = 0;
  let skipped = 0;
  let failed = 0;
  for (const chunk of ordered) {
    if (done + failed >= sel.limit) break;
    if (!sel.explicitIds && !sel.force) {
      const body0 = bestBody(chunk.text);
      if (chunk.bestPassport && chunk.bestPassport.inputHash === inputHash(body0)) { skipped += 1; continue; }
    }
    const body = bestBody(chunk.text);
    const hash = inputHash(body);
    if (sel.explicitIds && !sel.force && chunk.bestPassport && chunk.bestPassport.inputHash === hash) {
      console.log(`[describe-best] SKIP ${chunk.id}: паспорт актуален (inputHash совпадает; --force переопишет)`);
      skipped += 1;
      continue;
    }
    const pillar = pickPillar(chunk.pillar) ?? "PROOF";
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), ANALYST_STEP_TIMEOUT_MS);
      let result;
      try {
        const chat = (m: Parameters<typeof chatWithFallback>[0]) =>
          chatWithFallback(m, { case: "analyst", temperature: 0, maxTokens: ANALYST_MAX_TOKENS, responseFormat: { type: "json_object" }, signal: ctrl.signal });
        result = await analyzeText(
          { text: body, title: null, pillar, topic: chunk.topic ?? null, format: chunk.format ?? null },
          chat,
          {},
          rules,
        );
      } finally {
        clearTimeout(timer);
      }
      await upsertBestPassport({
        chunkId: chunk.id,
        inputText: body,
        passport: result.passport,
        llmModel: result.model,
        llmPromptVersion: result.promptVersion,
      });
      done += 1;
      console.log(`[describe-best] OK ${chunk.id} pillar=${pillar} model=${result.model} prompt=v${result.promptVersion} attempts=${result.attempts} dropped=${result.droppedQuotes} claims=${result.passport.claims.map((c) => c.id).join(",")}`);
      if (sel.print) {
        console.log(`[describe-best] JSON ${chunk.id} START`);
        console.log(JSON.stringify({ meta: { chunkId: chunk.id, pillar, model: result.model, cost: result.cost, promptVersion: result.promptVersion, attempts: result.attempts, droppedQuotes: result.droppedQuotes }, passport: result.passport }, null, 2));
        console.log(`[describe-best] JSON ${chunk.id} END`);
      }
    } catch (e) {
      failed += 1;
      console.error(`[describe-best] FAIL ${chunk.id}: ${(e as Error).message}`);
    }
  }
  console.log(`[describe-best] итог: done=${done} skipped=${skipped} failed=${failed}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => { console.error(e); process.exit(1); });
