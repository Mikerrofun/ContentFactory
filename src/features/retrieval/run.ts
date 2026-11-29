// CLI: npm run retrieve <anchorId> — 1 якорь → бандл в консоль (в БД не пишем).
import "dotenv/config";
import { prisma } from "./lib/prisma";
import { retrieveBundle } from "./index";
import { pickAnchor } from "./steps/anchor/anchor";

async function main() {
  const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
  const anchorId = arg ?? (await pickAnchor());
  if (!arg) console.log(`[retrieve] якорь выбран случайно (по depletion): ${anchorId}`);

  const result = await retrieveBundle({ anchorId });

  console.log("=== composition ===");
  console.log(JSON.stringify(result.composition, null, 2));
  console.log("=== counters ===");
  console.log(JSON.stringify(result.counters, null, 2));
  console.log(`=== truncated: ${result.truncated} ===`);
  console.log("=== context ===\n");
  console.log(result.context);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());