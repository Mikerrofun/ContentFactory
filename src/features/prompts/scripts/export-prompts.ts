// CLI: экспорт активных промптов из БД в канонические .md-файлы проекта.
// Запуск: npm run prompts:export [-- --registry=generation|validation] [--only=NAME1,NAME2]
import "dotenv/config";
import { exportPromptsToFiles } from "../lib/prompt-service";
import type { PromptRegistry } from "../types/prompt-revision.types";

async function main() {
  const regArg = process.argv.find((a) => a.startsWith("--registry="));
  const registry = regArg ? (regArg.slice("--registry=".length) as PromptRegistry) : undefined;
  const onlyArg = process.argv.find((a) => a.startsWith("--only="));
  const names = onlyArg ? onlyArg.slice("--only=".length).split(",").filter(Boolean) : undefined;

  const exported = await exportPromptsToFiles({ registry, names });
  for (const item of exported) {
    console.log(`exported [${item.registry}]: ${item.name} (v${item.version}) -> ${item.path}`);
  }
  console.log(`Total exported: ${exported.length}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
