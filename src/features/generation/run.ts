// CLI: npm run generate <anchorId> — retrieve → generate → пост в консоль (в БД не пишем).
// 1 якорь → бандл (retrieveBundle) → сырой пост (generatePost).
import "dotenv/config";
import { config } from "../../config/env";
import { prisma } from "../retrieval/lib/prisma";
import { retrieveBundle } from "../retrieval";
import { pickAnchor } from "../retrieval/steps/anchor/anchor";
import { generatePost } from "./index";
import type { Pillar, PostType } from "./types/generation.types";

async function main() {
  const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
  const anchorId = arg ?? (await pickAnchor());
  if (!arg) console.log(`[generate] якорь выбран случайно (по depletion): ${anchorId}`);

  // Тип/пиллар/формат — из argv или дефолты (в проде придут из контент-плана).
  const type = (process.env.GEN_TYPE as PostType) ?? "proof";
  const pillar = (process.env.GEN_PILLAR as Pillar) ?? "PROOF";
  const format = process.env.GEN_FORMAT ?? null;
  const description = process.env.GEN_DESCRIPTION ?? "Пост по теме якоря";

  // 1. Бандл из retrieval.
  const bundle = await retrieveBundle({ anchorId, trace: config.EVAL_KIT_ENABLED });

  // 2. Генерация (принимает BundleResult).
  const result = await generatePost({
    type,
    pillar,
    format,
    description,
    bundle,
    trace: config.EVAL_KIT_ENABLED,
  });

  console.log("=== post ===");
  console.log(`ЗАГОЛОВОК: ${result.title}`);
  console.log("");
  console.log(result.body);
  console.log("=== meta ===");
  console.log(
    JSON.stringify(
      {
        type: result.type,
        pillar: result.pillar,
        format: result.format,
        model: result.model,
        fallback: result.fallback,
        promptVersion: result.promptVersion,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());