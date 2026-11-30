import { runFactChunker } from "./fact/chunk";
import { runCaseChunker } from "./case/chunk";
import { runBestChunker } from "./best/chunk";
import { runAudienceChunker } from "./audience/chunk";
import { runSwipeChunker } from "./swipe/chunk";
import { runKnowledgeChunker } from "./knowledge/chunk";
import { KNOWLEDGE2_PATH, SOURCE_KNOWLEDGE2 } from "./knowledge/config";
import { readdirSync } from "node:fs";

// Следующий KNOW-#### по уже нарезанным файлам (для второго источника).
function nextKnowledgeIdStart(): number {
  try {
    const files = readdirSync("data/chunks/knowledge").filter((f) => /^KNOW-\d+\.json$/.test(f));
    const max = files.reduce((m, f) => Math.max(m, Number(f.match(/KNOW-(\d+)/)?.[1] ?? 0)), 0);
    return max + 1;
  } catch {
    return 1;
  }
}

function main() {
  const type = process.argv[2] ?? "fact";
  switch (type) {
    case "fact": {
      const { report } = runFactChunker();
      console.log(`[chunk] fact: ${report.total} чанков`);
      for (const [src, n] of Object.entries(report.bySource)) console.log(`  ${src}: ${n}`);
      break;
    }
    case "case": {
      const { report } = runCaseChunker();
      console.log(`[chunk] case: ${report.total} чанков`);
      for (const [src, n] of Object.entries(report.bySource)) console.log(`  ${src}: ${n}`);
      break;
    }
    case "best": {
      const { report } = runBestChunker();
      console.log(`[chunk] best: ${report.total} чанков`);
      for (const [src, n] of Object.entries(report.bySource)) console.log(`  ${src}: ${n}`);
      break;
    }
    case "audience": {
      const { report } = runAudienceChunker();
      console.log(`[chunk] audience: ${report.total} чанков`);
      for (const [src, n] of Object.entries(report.bySource)) console.log(`  ${src}: ${n}`);
      break;
    }
    case "swipe": {
      const { report } = runSwipeChunker();
      console.log(`[chunk] swipe: ${report.total} чанков`);
      for (const [src, n] of Object.entries(report.bySource)) console.log(`  ${src}: ${n}`);
      break;
    }
    case "knowledge": {
      const { report } = runKnowledgeChunker();
      console.log(`[chunk] knowledge: ${report.total} чанков`);
      for (const [src, n] of Object.entries(report.bySource)) console.log(`  ${src}: ${n}`);
      break;
    }
    case "knowledge2": {
      const { report } = runKnowledgeChunker({ path: KNOWLEDGE2_PATH, source: SOURCE_KNOWLEDGE2, idStart: nextKnowledgeIdStart() });
      console.log(`[chunk] knowledge2: ${report.total} чанков`);
      for (const [src, n] of Object.entries(report.bySource)) console.log(`  ${src}: ${n}`);
      break;
    }
    default:
      console.error(`[chunk] тип "${type}" не реализован (доступен: fact, case, best, audience, swipe, knowledge, knowledge2)`);
      process.exit(1);
  }
}

main();