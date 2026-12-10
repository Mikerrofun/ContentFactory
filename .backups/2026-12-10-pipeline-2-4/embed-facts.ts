// Разовый скрипт (2026-12-10, п.2–4): векторы ручных facts для knowledge.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { embedBatch } from "../../src/scripts/chunking/lib/embed/index";
import { config } from "../../src/config/env";
import { prisma } from "../../src/db/prisma";

const meta = JSON.parse(
  readFileSync(".backups/2026-12-10-pipeline-2-4/manual-knowledge-meta.json", "utf8"),
) as Record<string, { facts: string[] }>;

const req = {
  model: config.EMBEDDING_MODEL,
  inputType: config.EMBEDDING_INPUT_TYPE,
  dims: config.EMBEDDING_DIM,
};

async function main() {
  for (const [id, m] of Object.entries(meta)) {
    const vecs = await embedBatch(m.facts, req);
    await prisma.chunk.update({ where: { id }, data: { factEmbeddings: vecs } });
    console.log(id, "factEmbeddings:", vecs.length, "x", vecs[0]?.length);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
