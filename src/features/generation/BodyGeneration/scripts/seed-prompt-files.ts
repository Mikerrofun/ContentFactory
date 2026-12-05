// Сид промпт-файлов в PromptGenerationsFiles (upsert по name).
// Запуск: npx tsx src/features/generation/BodyGeneration/scripts/seed-prompt-files.ts
import "dotenv/config";
import { readFileSync } from "node:fs";
import { prisma } from "@/db/prisma";

// name = ключ; order = позиция (для стабильной сортировки секций).
const FILES: { name: string; path: string }[] = [
  { name: "PILLARS", path: "docs/Facts:Case:Best/PILLARS.md" },
  { name: "VOICE", path: "docs/Facts:Case:Best/VOICE.md" },
  { name: "GUARDRAILS", path: "docs/Facts:Case:Best/GUARDRAILS.md" },
  { name: "STANDARD", path: "docs/Facts:Case:Best/STANDARD.md" },
  { name: "TOPICS", path: "docs/Facts:Case:Best/TOPICS.md" },
  { name: "LESSONS", path: "docs/Info_ForGeneration/LESSONS.md" },
  { name: "STYLE_TRANSLATION", path: "docs/Info_ForGeneration/STYLE_TRANSLATION.md" },
  { name: "VOICE_FINGERPRINT", path: "docs/Info_ForGeneration/VOICE_FINGERPRINT.md" },
  { name: "CONTENT_LEVELS", path: "docs/Info_ForGeneration/CONTENT_LEVELS.md" },
  { name: "PRODUCT_FACTS", path: "docs/Info_ForGeneration/PRODUCT_FACTS.md" },
  { name: "anti_markers", path: "docs/Info_ForGeneration/Markers/anti_markers.md" },
  { name: "biomarkers", path: "docs/Info_ForGeneration/Markers/biomarkers.md" },
  { name: "emotional_markers", path: "docs/Info_ForGeneration/Markers/emotional_markers.md" },
  { name: "fear_markers", path: "docs/Info_ForGeneration/Markers/fear_markers.md" },
  { name: "humanizer", path: "docs/Info_ForGeneration/Skills/SKILL.md" },
  { name: "copy-writing", path: "docs/Info_ForGeneration/Skills/copy-writing-principles.md" },
  { name: "title-examples", path: "docs/Info_ForGeneration/title-examples.md" },
  { name: "title-skill", path: "docs/Info_ForGeneration/Skills/SKILL(Title_generation).md" },
  { name: "Generation_Judge_Rules", path: "docs/Info_ForGeneration/Generation_Judge_Rules.md" },
  { name: "Generation_Cleaner_Prompt", path: "docs/Info_ForGeneration/Generation_Cleaner_Prompt.md" },
];

async function main() {
  for (const [i, f] of FILES.entries()) {
    const text = readFileSync(f.path, "utf8");
    await prisma.promptGenerationsFiles.upsert({
      where: { name: f.name },
      update: { text, order: i + 1 },
      create: { name: f.name, text, order: i + 1 },
    });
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