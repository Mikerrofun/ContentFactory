// CLI: npm run retrieve <anchorId> — 1 якорь → бандл в консоль (в БД не пишем).
// При EVAL_KIT_ENABLED — после бандла прогоняем eval (tracker → judge → final) и печатаем 5 метрик.
import "dotenv/config";
import { config } from "../../config/env";
import { prisma } from "./lib/prisma";
import { retrieveBundle } from "./index";
import { pickAnchor } from "./steps/anchor/anchor";
import { evalRetrieve } from "./eval";
import { formatMetrics } from "./eval/metrics";

async function main() {
  const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
  const anchorId = arg ?? (await pickAnchor());
  if (!arg) console.log(`[retrieve] якорь выбран случайно (по depletion): ${anchorId}`);

  const result = await retrieveBundle({ anchorId, trace: config.EVAL_KIT_ENABLED });

  console.log("=== composition ===");
  console.log(JSON.stringify(result.composition, null, 2));
  console.log("=== counters ===");
  console.log(JSON.stringify(result.counters, null, 2));
  console.log(`=== truncated: ${result.truncated} ===`);
  console.log("=== context ===\n");
  console.log(result.context);

  // Единственный гейт eval — внутри evalRetrieve (EVAL_KIT_ENABLED). null → тихий skip, печати нет.
  const evalResult = await evalRetrieve(result, result.trace ?? null);
  if (evalResult) {
    console.log("=== eval ===");
    if (evalResult.ok && evalResult.metrics) {
      console.log(formatMetrics(evalResult.metrics));
      console.log(`tracker: ${evalResult.trackerPath ?? "(skip)"}`);
      console.log(`final:   ${evalResult.finalPath ?? "(skip)"}`);
    } else {
      console.log(`bundle judge failed: ${evalResult.error}`);
      console.log(`tracker: ${evalResult.trackerPath ?? "(skip)"} (final пропущен)`);
    }
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());