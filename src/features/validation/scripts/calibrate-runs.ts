// Калибровка groundedness на живых постах из БД: GeneratedPost + RetrievalBundle ->
// настоящий runValidation (аналитик -> groundedness, промты из ValidationFiles, Shadow).
// Пишет ValidationRun как обычный прогон. Падение шага печатается честно и батч продолжается.
// Запуск: npx tsx src/features/validation/scripts/calibrate-runs.ts [ID...]
// Без аргументов — дефолтный набор из трёх постов (PROOF свежий / METHOD / PROOF малый бандл).
import "dotenv/config";
import { prisma } from "@/db/prisma";
import { runValidation } from "../Validation";
import type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";

const DEFAULT_IDS = [
  "cmxko8e170002piovhxyfq7mi", // PROOF, бандл ~43k
  "cmxdekgqs0008a0ovixbrn5tn", // METHOD, бандл ~64k
  "cmxi2lp4g0002qcova16u0fu5", // PROOF, бандл ~14k
];

const TYPE_TO_PILLAR: Record<string, Pillar> = {
  proof: "PROOF",
  method: "METHOD",
  trust: "TRUST",
  human: "HUMAN",
};

function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}… [+${s.length - n}]` : s;
}

async function main() {
  const ids = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const targets = ids.length ? ids : DEFAULT_IDS;
  console.log(`[calibrate] постов: ${targets.length}`);

  for (const id of targets) {
    const post = await prisma.generatedPost.findUnique({
      where: { id },
      select: { id: true, title: true, type: true, pipelineRunId: true, body: true },
    });
    if (!post) {
      console.log(`\n=== ${id}: НЕ НАЙДЕН в GeneratedPost ===`);
      continue;
    }
    const pillar = TYPE_TO_PILLAR[post.type] ?? "PROOF";
    const bundle = post.pipelineRunId
      ? await prisma.retrievalBundle.findUnique({ where: { pipelineRunId: post.pipelineRunId }, select: { context: true } })
      : null;
    const runMeta = post.pipelineRunId
      ? await prisma.pipelineRun.findUnique({ where: { id: post.pipelineRunId }, select: { topic: true, format: true } })
      : null;
    console.log(`\n=== ${id} | ${post.type} | title: ${post.title} | body=${post.body.length} | bundle=${bundle?.context.length ?? 0} ===`);
    console.log(`--- текст поста ---\n${post.body}\n--- конец текста ---`);
    try {
      const out = await runValidation({
        text: post.body,
        title: post.title,
        pillar,
        topic: runMeta?.topic ?? null,
        format: runMeta?.format ?? null,
        generatedPostId: post.id,
        pipelineRunId: post.pipelineRunId,
        bundleContext: bundle?.context ?? null,
      });
      console.log(`[calibrate] validationRunId=${out.validationRunId} verdict=${out.verdict} cost=${out.cost.toFixed(4)}`);
      if (out.passport) {
        console.log(`[аналитик] claims=${out.passport.claims.length} numbers=${out.passport.numbers.length} summary: ${clip(out.passport.summary, 400)}`);
      }
      for (const c of out.checks) {
        console.log(`[groundedness] score=${c.score} model=${c.model} attempts=${c.attempts} dropped=${c.droppedQuotes} issues=${c.issues.length}`);
        for (const i of c.issues) {
          console.log(`  • [${i.severity}] claim=${i.claimId ?? "—"} quote: «${i.quote}»`);
          console.log(`    reason: ${clip(i.reason, 1500)}`);
        }
      }
    } catch (e) {
      console.log(`[calibrate] FALL ${id}: ${(e as Error).message}`);
    }
  }
  console.log("\n[calibrate] готово");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
