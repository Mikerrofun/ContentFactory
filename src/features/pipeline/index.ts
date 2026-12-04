// Pipeline: pillar → якорь → PipelineRun(pending) → retrieve → saveBundle → eval →
// генерация тела → генерация заголовка → persist. Корень прогона (PipelineRun) создаётся
// в начале и обновляется по шагам; артефакты (bundle/eval/post) отходят от него по FK.
// Вход: --pillar PROOF|METHOD|TRUST|HUMAN. Всегда пишет в БД. Ошибка retrieval → падаем.
import "dotenv/config";
import { prisma } from "@/features/retrieval/lib/prisma";
import { retrieveBundle } from "@/features/retrieval";
import { evalRetrieve } from "@/features/retrieval/eval";
import { generateBody } from "@/features/generation/BodyGeneration";
import { chatWithFallback } from "@/features/generation/BodyGeneration/lib/llm";
import { pickAnchorByPillar } from "@/features/generation/BodyGeneration/lib/pick-anchor";
import { pillarToPostType, saveGeneratedPost } from "@/features/generation/BodyGeneration/lib/persist-generation";
import { collectUsedPromptFiles } from "@/features/generation/lib/prompt-file-usage";
import { generateTitle, loadTitleFiles } from "@/features/generation/title";
import { saveRetrievalBundle } from "./lib/persist-bundle";
import { createPipelineRun, updatePipelineRun } from "./lib/pipeline-run";
import type { PipelineDeps, PipelineOutput, Pillar } from "./types";
import type { GenerationResult } from "@/features/generation/BodyGeneration/types/generation.types";

const defaultChat: NonNullable<PipelineDeps["chat"]> = (messages) => chatWithFallback(messages);

export async function runPipeline(pillar: Pillar, deps: PipelineDeps = {}, anchorOverride?: string): Promise<PipelineOutput> {
  const pickAnchor = deps.pickAnchor ?? pickAnchorByPillar;
  const retrieve = deps.retrieve ?? retrieveBundle;
  const makeBody = deps.generateBody ?? generateBody;
  const makeTitle = deps.generateTitle ?? generateTitle;
  const loadTitle = deps.loadTitleFiles ?? loadTitleFiles;
  const chat = deps.chat ?? defaultChat;
  const save = deps.save ?? saveGeneratedPost;
  const createRun = deps.createRun ?? createPipelineRun;
  const updateRun = deps.updateRun ?? updatePipelineRun;
  const saveBundle = deps.saveBundle ?? saveRetrievalBundle;
  const collectPromptFiles = deps.collectPromptFiles ?? collectUsedPromptFiles;
  // Eval пишет EvalRun всегда (force), поэтому trace собираем всегда.
  const runEval = deps.eval ?? ((result, trace, pipelineRunId) => evalRetrieve(result, trace, {}, { force: true, pipelineRunId }));

  const trace = true;

  const anchorId = anchorOverride ?? (await pickAnchor(pillar));

  // Корень прогона — до retrieval, чтобы крах оставил след (status=failed).
  const runId = await createRun({ pillar, anchorId });

  try {
    const bundle = await retrieve({ anchorId, trace });
    const topic = bundle.anchor.profile.topic;
    const format = bundle.anchor.profile.format;

    // Бандл в БД (раньше не писался) + статус retrieved.
    await saveBundle(runId, bundle);
    await updateRun(runId, { status: "retrieved", topic, format });

    // EvalRun пишется в БД на каждый прогон (снимок + judge). Сбой judge не роняет pipeline.
    await runEval(bundle, bundle.trace ?? null, runId);
    await updateRun(runId, { status: "evaluated" });

    // 1. Тело поста (без заголовка).
    const body = await makeBody(
      { pillar, format, description: topic ?? "", bundle, trace },
      { chat },
    );

    // 2. Заголовок — отдельный шаг, только по готовому телу.
    const { title } = await makeTitle(
      {
        topic,
        pillar,
        format: format ?? null,
        body: body.body,
        files: await loadTitle(),
      },
      chat,
    );

    // Какие промпт-файлы (имя + версия) использовались при генерации.
    const promptFiles = await collectPromptFiles();

    const result: GenerationResult = {
      title,
      body: body.body,
      pillar,
      format: format ?? null,
      model: body.model,
      fallback: body.fallback,
      promptVersion: body.promptVersion,
      prompt: body.prompt,
      promptFiles,
    };

    await updateRun(runId, { status: "generated" });
    const id = await save({ type: pillarToPostType(pillar), anchorId, topic, format, pipelineRunId: runId }, result);

    return { id, anchorId, pillar, topic, format, result };
  } catch (e) {
    await updateRun(runId, { status: "failed", error: (e as Error).message });
    throw e;
  }
}

// CLI: npm run pipeline -- PROOF [anchorId]
async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const pillarArg = (args[0] ?? "").toUpperCase() as Pillar;
  if (!["PROOF", "METHOD", "TRUST", "HUMAN"].includes(pillarArg)) {
    throw new Error(`Укажи pillar: PROOF | METHOD | TRUST | HUMAN (получено: ${args[0] ?? "—"})`);
  }
  const anchorOverride = args[1];

  const out = await runPipeline(pillarArg, {}, anchorOverride);
  console.log("=== generated post ===");
  console.log(`id: ${out.id}`);
  console.log(`pillar: ${out.pillar}`);
  console.log(`anchorId: ${out.anchorId}`);
  console.log(`topic: ${out.topic ?? "—"}`);
  console.log(`format: ${out.format ?? "—"}`);
  console.log("");
  console.log(`ЗАГОЛОВОК: ${out.result.title}`);
  console.log("");
  console.log(out.result.body);
  console.log("=== meta ===");
  console.log(JSON.stringify({
    model: out.result.model,
    fallback: out.result.fallback,
    promptVersion: out.result.promptVersion,
  }, null, 2));
}

if (process.argv[1] && process.argv[1].endsWith("index.ts")) {
  main()
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}

export * from "./types";