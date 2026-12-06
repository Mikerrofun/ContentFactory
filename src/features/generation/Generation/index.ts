// Оркестратор шага Generation: G1 assemble → create(post+draft) → G2 cleaner → G3 multi ×3 →
// G4/G5 judge → G6 title → G7 persist. После каждого шага обновляет GeneratedPost.status.
// Все вызовы модели — через withRetry (внутри chatWithFallback/chatTemp).
import { chatWithFallback } from "../BodyGeneration/lib/llm";
import { createGeneratedPost, pillarToPostType, saveGenerationResult } from "../BodyGeneration/lib/persist-generation";
import { generateTitle, loadTitleFiles } from "../title";
import { persistPrompts } from "../lib/persist-prompts";
import { assembleStep } from "./steps/assemble";
import { cleanPrompt } from "./steps/cleaner";
import { generateDrafts } from "./steps/multi";
import { judgeDrafts } from "./steps/judge";
import type { ChatFn } from "../BodyGeneration/lib/chat-types";
import type { GenerationInput } from "../BodyGeneration/types/generation.types";
import type {
  FlowState,
  GenerationDeps,
  RunGenerationInput,
  RunGenerationOutput,
} from "./types/generation-flow.types";

export async function runGeneration(input: RunGenerationInput, deps: GenerationDeps = {}): Promise<RunGenerationOutput> {
  const chat: ChatFn = deps.chat ?? ((m) => chatWithFallback(m));
  const chatTemp: NonNullable<GenerationDeps["chatTemp"]> =
    deps.chatTemp ?? ((m, t) => chatWithFallback(m, { temperature: t }));
  // Cleaner — свой кейс (Qwen4 Flex, кэш статик. промпта), увеличенный вывод под большие диффы.
  const chatCleaner: ChatFn = deps.chatCleaner ?? ((m) => chatWithFallback(m, { case: "cleaner", maxTokens: 15000 }));

  const genInput: GenerationInput = {
    pillar: input.pillar,
    format: input.format,
    description: input.description,
    bundle: input.bundle,
    trace: input.trace,
  };

  const flow: FlowState = {
    pipelineRunId: input.pipelineRunId,
    generatedPostId: null,
    input: genInput,
    bundle: input.bundle,
  };

  const createPost = deps.createGeneratedPost ?? createGeneratedPost;
  const writePrompts = deps.persistPrompts ?? persistPrompts;
  const doAssemble = deps.assemble ?? assembleStep;
  const doClean = deps.cleanPrompt ?? cleanPrompt;
  const doDrafts = deps.generateDrafts ?? generateDrafts;
  const doJudge = deps.judge ?? ((drafts, c) => judgeDrafts(flow.generatedPostId!, drafts, c));
  const makeTitle = deps.generateTitle ?? generateTitle;
  const loadTitle = deps.loadTitleFiles ?? loadTitleFiles;
  const saveResult = deps.saveResult ?? saveGenerationResult;

  // G1. assemble (в памяти; БД не трогаем).
  flow.assembledPrompt = await doAssemble(genInput);

  // Создаём GeneratedPost сразу с promptDraft + status=assembled (FK для judge).
  flow.generatedPostId = await createPost({
    pipelineRunId: input.pipelineRunId,
    type: pillarToPostType(input.pillar),
    anchorId: input.anchorId,
    topic: input.topic,
    format: input.format,
    promptDraft: flow.assembledPrompt,
  });

  // G2. cleaner (diff-агент) — читает promptDraft из БД, пишет prompt только при ok.
  // При ok=false (откат) prompt НЕ пишем; для G3 берём cleanPrompt из assembled (result.text).
  try {
    const cleaned = await doClean(flow.generatedPostId, chatCleaner);
    flow.cleanPrompt = cleaned.text;
    if (cleaned.ok) {
      await writePrompts(flow.generatedPostId, { prompt: cleaned.text, status: "cleaned" });
    } else {
      console.warn(`[generation] cleaner откатился на assembled (ok=false) для ${flow.generatedPostId}`);
      await writePrompts(flow.generatedPostId, { status: "cleaned" });
    }

    // G3. multi ×3 → status=drafted. Углы — по пиллару (тип поста) + seed=generatedPostId (ротация).
    flow.drafts = await doDrafts(flow.cleanPrompt, chatTemp, input.pillar, flow.generatedPostId);
    await writePrompts(flow.generatedPostId, { status: "drafted" });

    // G4/G5. judge (свои колонки) → status=judged.
    const judged = await doJudge(flow.drafts, chat);
    flow.winner = judged.winner;
    await writePrompts(flow.generatedPostId, { status: "judged" });

    // G6. title — по телу победителя → status=titled.
    const { title } = await makeTitle(
      { topic: input.topic, pillar: input.pillar, format: input.format, body: flow.winner.text, files: await loadTitle() },
      chat,
    );
    await writePrompts(flow.generatedPostId, { status: "titled" });

    // G7. persist result (body/model/fallback победителя) + status=done.
    await saveResult(flow.generatedPostId, {
      title,
      body: flow.winner.text,
      model: flow.winner.model,
      fallback: flow.winner.fallback,
      status: "done",
    });

    return {
      generatedPostId: flow.generatedPostId,
      title,
      body: flow.winner.text,
      model: flow.winner.model,
      fallback: flow.winner.fallback,
    };
  } catch (e) {
    await writePrompts(flow.generatedPostId, { status: "failed" }).catch((we) => {
      console.error(`[generation] не удалось записать status=failed: ${(we as Error).message}`);
    });
    throw e;
  }
}

export * from "./types/generation-flow.types";