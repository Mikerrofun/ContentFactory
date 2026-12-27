// CLI-скрипт принудительного полного пересчёта роллапов и снапшотов: npm run stats:rebuild
import { prisma } from "@/db/prisma";
import { updateStatistics } from "../server/sync";

async function main() {
  const startedAt = Date.now();
  const result = await updateStatistics({ forceRebuild: true });
  const elapsedMs = Date.now() - startedAt;
  console.log(
    JSON.stringify(
      {
        ok: true,
        elapsedMs,
        ...result,
      },
      null,
      2,
    ),
  );
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("[stats:rebuild] Ошибка:", err);
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
