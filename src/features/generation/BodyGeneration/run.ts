// CLI: npm run generate <anchorId> — retrieve → генерация тела → генерация заголовка (в БД не пишем).
import "dotenv/config";
import { config } from "@/config/env";
import { prisma } from "@/features/retrieval/lib/prisma";
import { retrieveBundle } from "@/features/retrieval";
import { pickAnchor } from "@/features/retrieval/steps/anchor/anchor";
import { generateBody } from "./index";
import { chatWithFallback } from "./lib/llm";
import { generateTitle, loadTitleFiles } from "../title";
import type { Pillar } from "./types/generation.types";

async function main() {
  const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
  const anchorId = arg ?? (await pickAnchor());
  if (!arg) console.log(`[generate] якорь выбран случайно (по depletion): ${anchorId}`);

  const pillar = (process.env.GEN_PILLAR as Pillar) ?? "PROOF";
  const format = process.env.GEN_FORMAT ?? null;
  const description = process.env.GEN_DESCRIPTION ?? "Пост по теме якоря";
  const trace = config.EVAL_KIT_ENABLED;
  const chat = (messages: Parameters<typeof chatWithFallback>[0]) => chatWithFallback(messages);

  const bundle = await retrieveBundle({ anchorId, trace });

  const body = await generateBody({ pillar, format, description, bundle, trace }, { chat });
  const { title } = await generateTitle(
    {
      topic: bundle.anchor.profile.topic,
      pillar,
      format: format ?? null,
      body: body.body,
      files: await loadTitleFiles(),
    },
    chat,
  );

  console.log("=== post ===");
  console.log(`ЗАГОЛОВОК: ${title}`);
  console.log("");
  console.log(body.body);
  console.log("=== meta ===");
  console.log(
    JSON.stringify(
      {
        pillar,
        format,
        model: body.model,
        fallback: body.fallback,
        promptVersion: body.promptVersion,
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