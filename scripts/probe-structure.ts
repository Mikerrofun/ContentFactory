// Временный пробный прогон ТОЛЬКО чекера structure на 3 готовых постах из ValidationRun.
// Использование: npx tsx scripts/probe-structure.ts
import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { prisma } from "@/db/prisma";
import { Prisma } from "@/generated/prisma/client";
import { loadStructurePrompt } from "@/features/validation/Validation/steps/checkers/structure/input";
import { checkStructure } from "@/features/validation/Validation/steps/checkers/structure";
import { STRUCTURE_MAX_TOKENS } from "@/features/validation/Validation/config/validation.config";
import { chatWithFallback } from "@/features/generation/BodyGeneration/lib/llm";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { TextPassport } from "@/features/validation/Validation/steps/analyst/types";

const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

async function main() {
  // 1) Факт из БД: строка промта structure именно тем loader'ом, что зовёт рантайм.
  const loaded = await loadStructurePrompt();
  const localMd = readFileSync("docs/Info_ForGeneration/validation/Validation_Structure_Prompt.md", "utf8");
  const baseRow = await prisma.validationFiles.findUnique({
    where: { name: "Validation_SubAgents_Base_Prompt" },
    select: { fileVersion: true, text: true },
  });
  console.log("=== ПРОМПТ ИЗ БД ===");
  console.log(`structure: version=${loaded.version} chars=${loaded.text.length} sha16=${sha(loaded.text)}`);
  console.log(`local .md: chars=${localMd.length} sha16=${sha(localMd)} identical=${loaded.text === localMd}`);
  console.log(`base: version=${baseRow?.fileVersion} chars=${baseRow?.text.length}`);
  console.log(`starts: ${JSON.stringify(loaded.text.slice(0, 80))}`);
  console.log(`hasMarkerC01=${loaded.text.includes("С01")} hasDiag=${loaded.text.includes("НЕ редактор")}`);

  // 2) Три последних ValidationRun с паспортом аналитика (текст = inputText, паспорт = analysis[0].passport).
  const runs = await prisma.validationRun.findMany({
    where: { analysis: { not: Prisma.JsonNull } },
    orderBy: { createdAt: "desc" },
    take: 12,
    select: { id: true, generatedPostId: true, pipelineRunId: true, type: true, inputText: true, analysis: true, verdict: true, createdAt: true },
  });
  const picked = runs.filter((r) => {
    const a = r.analysis as unknown as Array<{ passport?: unknown }>;
    return Array.isArray(a) && a[0]?.passport && r.inputText.length > 500;
  }).slice(0, 3);
  console.log(`\n=== ВЗЯТО ПОСТОВ: ${picked.length} (из последних ${runs.length} ValidationRun) ===`);

  const chat: ChatFn = (m) =>
    chatWithFallback(m, { case: "structure", temperature: 0, maxTokens: STRUCTURE_MAX_TOKENS, responseFormat: { type: "json_object" } });

  const results: unknown[] = [];
  for (const [i, r] of picked.entries()) {
    const analysis = r.analysis as unknown as Array<{ passport: TextPassport; model?: string }>;
    const passport = analysis[0].passport;
    const post = r.generatedPostId
      ? await prisma.generatedPost.findUnique({ where: { id: r.generatedPostId }, select: { topic: true, title: true, model: true } })
      : null;
    console.log(`\n--- ПОСТ ${i + 1}: ValidationRun=${r.id} createdAt=${r.createdAt.toISOString()} type=${r.type} topic=${post?.topic ?? "—"} genModel=${post?.model ?? "—"} chars=${r.inputText.length} verdictБыло=${r.verdict ?? "—"} analystModel=${analysis[0].model ?? "—"} ---`);
    console.log(`TITLE: ${post?.title ?? "(нет)"}`);
    console.log(`TEXT:\n${r.inputText.slice(0, 4000)}`);
    const t0 = Date.now();
    try {
      const res = await checkStructure(
        { text: r.inputText, passport, pillar: r.type.toUpperCase() as import("@/features/generation/BodyGeneration/types/generation.types").Pillar, topic: post?.topic ?? null },
        chat,
        {},
        1,
      );
      const ms = Date.now() - t0;
      console.log(`\nRESULT ${i + 1}: score=${res.conclusion.score} issues=${res.conclusion.issues.length} model=${res.model} cost=${res.cost} attempts=${res.attempts} droppedQuotes=${res.droppedQuotes} promptVersion=${res.promptVersion} baseVersion=${res.basePromptVersion} ms=${ms}`);
      for (const [j, issue] of res.conclusion.issues.entries()) {
        console.log(`  [${j + 1}] severity=${issue.severity} claimId=${issue.claimId ?? "—"} quote=${JSON.stringify(issue.quote)}`);
        console.log(`      reason: ${issue.reason}`);
      }
      results.push({ post: i + 1, validationRunId: r.id, type: r.type, topic: post?.topic ?? null, title: post?.title ?? null, text: r.inputText, score: res.conclusion.score, issues: res.conclusion.issues, model: res.model, cost: res.cost, attempts: res.attempts, droppedQuotes: res.droppedQuotes, promptVersion: res.promptVersion, basePromptVersion: res.basePromptVersion, ms });
    } catch (e) {
      console.log(`\nRESULT ${i + 1}: THROW ${(e as Error).message}`);
      results.push({ post: i + 1, validationRunId: r.id, error: (e as Error).message });
    }
  }
  writeFileSync("/tmp/structure-probe-results.json", JSON.stringify({ prompt: { version: loaded.version, chars: loaded.text.length, sha16: sha(loaded.text), identicalToLocalMd: loaded.text === localMd }, results }, null, 2));
  console.log("\nSaved: /tmp/structure-probe-results.json");
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
