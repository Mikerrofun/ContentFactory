// Сид промпт-файлов генерации в PromptGenerationsFiles через сервис PromptRevision.
// Запуск: npx tsx src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts [--only=NAME1,NAME2] [--force-restore] [--comment=...]
import "dotenv/config";
import { readFileSync } from "node:fs";
import { prisma } from "@/db/prisma";
import { GENERATION_PROMPT_FILES, updatePrompt } from "@/features/prompts";

async function main() {
  const onlyArg = process.argv.find((a) => a.startsWith("--only="));
  const only = onlyArg ? onlyArg.slice("--only=".length).split(",").filter(Boolean) : null;
  const forceRestore = process.argv.includes("--force-restore");
  const commentArg = process.argv.find((a) => a.startsWith("--comment="));
  const comment = commentArg ? commentArg.slice("--comment=".length) : undefined;

  const targets = only
    ? GENERATION_PROMPT_FILES.filter((f) => only.includes(f.name))
    : GENERATION_PROMPT_FILES;
  if (only && targets.length !== only.length) {
    console.error(`Unknown names in --only: ${only.filter((n) => !targets.some((t) => t.name === n)).join(", ")}`);
    process.exit(1);
  }

  for (const f of targets) {
    const rawText = readFileSync(f.path, "utf8");
    const res = await updatePrompt("generation", f.name, rawText, {
      changeSource: "seed",
      order: f.order,
      forceRestore,
      comment,
    });
    if (res.status === "unchanged") {
      console.log(`skip unchanged: ${f.name} (v${res.version})`);
    } else if (res.status === "restored") {
      console.log(`restored: ${f.name} (v${res.fromVersion} -> v${res.version})`);
    } else {
      console.log(`${res.baseVersion === null ? "created" : "updated"}: ${f.name} -> v${res.version}`);
    }
  }

  const count = await prisma.promptGenerationsFiles.count();
  console.log(`Seeded. Rows in PromptGenerationsFiles: ${count}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
