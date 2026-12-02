// Pipeline: pillar → якорь → retrieve → generate → persist → печать.
// Вход: --pillar PROOF|METHOD|TRUST|HUMAN. Всегда пишет в БД. Ошибка retrieval → падаем.
import { prisma } from "../retrieval/lib/prisma";
import { retrieveBundle } from "../retrieval";
import { evalRetrieve } from "../retrieval/eval";
import { generatePost } from "./index";
import { pickAnchorByPillar } from "./lib/pick-anchor";
import { pillarToPostType, saveGeneratedPost } from "./lib/persist-generation";
import type { PipelineDeps, PipelineOutput, Pillar } from "./types";

export async function runPipeline(pillar: Pillar, deps: PipelineDeps = {}): Promise<PipelineOutput> {
  const pickAnchor = deps.pickAnchor ?? pickAnchorByPillar;
  const retrieve = deps.retrieve ?? retrieveBundle;
  const generate = deps.generate ?? generatePost;
  const save = deps.save ?? saveGeneratedPost;
  const runEval = deps.eval ?? ((result, trace) => evalRetrieve(result, trace, {}, { force: true }));

  // Eval пишет EvalRun всегда (force), поэтому trace собираем всегда.
  const trace = true;

  const anchorId = await pickAnchor(pillar);
  const bundle = await retrieve({ anchorId, trace });
  const topic = bundle.anchor.profile.topic;
  const format = bundle.anchor.profile.format;

  // EvalRun пишется в БД на каждый прогон (снимок + judge). Сбой judge не роняет pipeline.
  await runEval(bundle, bundle.trace ?? null);

  const result = await generate({
    type: pillarToPostType(pillar),
    pillar,
    format,
    description: topic ?? "",
    bundle,
    trace,
  });

  const id = await save({ pillar: pillarToPostType(pillar), anchorId, topic, format }, result);

  return { id, anchorId, pillar, topic, format, result };
}

// CLI: npm run pipeline -- PROOF
async function main() {
  const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
  const pillar = (arg ?? "").toUpperCase() as Pillar;
  if (!["PROOF", "METHOD", "TRUST", "HUMAN"].includes(pillar)) {
    throw new Error(`Укажи pillar: PROOF | METHOD | TRUST | HUMAN (получено: ${arg ?? "—"})`);
  }

  const out = await runPipeline(pillar);
  console.log("=== generated post ===");
  console.log(`id: ${out.id}`);
  console.log(`pillar: ${out.pillar}`);
  console.log(`anchorId: ${out.anchorId}`);
  console.log(`topic: ${out.topic ?? "—"}`);
  console.log(`format: ${out.format ?? "—"}`);
  console.log("");
  console.log(`ЗАГОЛОВОК: ${out.result.title}`);
  console.log("");
  console.log(out.result.body);
  console.log("=== meta ===");
  console.log(JSON.stringify({
    model: out.result.model,
    fallback: out.result.fallback,
    promptVersion: out.result.promptVersion,
  }, null, 2));
}

if (process.argv[1] && process.argv[1].endsWith("pipeline.ts")) {
  main()
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}