// CLI-раннер контура Depletion: npm run depletion:run -- --runId=<id> [--target=dev|cron]
import { prisma } from "@/db/prisma";
import { runDepletionAnalysis, type DepletionTarget } from "../index";

function readFlag(argv: string[], name: string): string | undefined {
  const hit = argv.find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1).trim() : undefined;
}

async function main() {
  const argv = process.argv.slice(2);
  const pipelineRunId = readFlag(argv, "--runId");
  if (!pipelineRunId) {
    throw new Error("Укажи --runId=<PipelineRun.id> [--target=dev|cron]");
  }

  const rawTarget = readFlag(argv, "--target");
  const target: DepletionTarget = rawTarget === "cron" ? "cron" : "dev";

  const out = await runDepletionAnalysis({ pipelineRunId, target });
  console.log(JSON.stringify(out, null, 2));
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("[depletion:run] Ошибка:", err);
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
