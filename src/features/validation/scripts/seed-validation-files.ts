// Сид промпт-файлов валидации в ValidationFiles (upsert по name).
// Запуск: npx tsx src/features/validation/scripts/seed-validation-files.ts [--only=NAME]
import "dotenv/config";
import { readFileSync } from "node:fs";
import { prisma } from "@/db/prisma";

// name = строка ValidationFiles.name; order = позиция для стабильной сортировки.
const FILES: { name: string; path: string }[] = [
  { name: "Validation_SubAgents_Base_Prompt", path: "docs/Info_ForGeneration/Validation_SubAgents_Base_Prompt.md" },
  { name: "Validation_Analyst_Prompt", path: "docs/Info_ForGeneration/Validation_Analyst_Prompt.md" },
  { name: "Validation_Groundedness_Prompt", path: "docs/Info_ForGeneration/Validation_Groundedness_Prompt.md" },
  { name: "Validation_Compliance_Prompt", path: "docs/Info_ForGeneration/Validation_Compliance_Prompt.md" },
  { name: "Validation_Voice_Tone_Prompt", path: "docs/Info_ForGeneration/Validation_Voice_Tone_Prompt.md" },
  { name: "Validation_AI_Tells_Prompt", path: "docs/Info_ForGeneration/Validation_AI_Tells_Prompt.md" },
  { name: "Validation_Structure_Prompt", path: "docs/Info_ForGeneration/Validation_Structure_Prompt.md" },
  { name: "Validation_Synthesizer_Prompt", path: "docs/Info_ForGeneration/Validation_Synthesizer_Prompt.md" },
];

async function main() {
  const onlyArg = process.argv.find((a) => a.startsWith("--only="));
  const only = onlyArg ? onlyArg.slice("--only=".length).split(",").filter(Boolean) : null;
  const targets = only ? FILES.filter((f) => only.includes(f.name)) : FILES;
  if (only && targets.length !== only.length) {
    console.error(`Unknown names in --only: ${only.filter((n) => !targets.some((t) => t.name === n)).join(", ")}`);
    process.exit(1);
  }

  for (const f of targets) {
    const text = readFileSync(f.path, "utf8");
    const existing = await prisma.validationFiles.findUnique({ where: { name: f.name } });
    const order = FILES.findIndex((x) => x.name === f.name) + 1;
    if (existing && existing.text === text) {
      console.log(`skip unchanged: ${f.name} (v${existing.fileVersion})`);
      continue;
    }
    const nextVersion = existing ? String(parseInt(existing.fileVersion, 10) + 1) : "1";
    await prisma.validationFiles.upsert({
      where: { name: f.name },
      update: { text, order, fileVersion: nextVersion },
      create: { name: f.name, text, order, fileVersion: nextVersion },
    });
    console.log(`${existing ? "updated" : "created"}: ${f.name} -> v${nextVersion}`);
  }

  const count = await prisma.validationFiles.count();
  console.log(`Seeded. Rows in ValidationFiles: ${count}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
