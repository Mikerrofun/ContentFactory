// Типы pipeline (вход/выход/DI).
import type { BundleResult, Trace } from "@/features/retrieval";
import type {
  BodyResult,
  GenerateBodyDeps,
  GenerationInput,
  GenerationResult,
  Pillar,
  PostType,
} from "./BodyGeneration/types/generation.types";
import type { GenerateTitleFn } from "./title/types/title.types";
import type { ChatFn } from "./BodyGeneration/lib/chat-types";

export * from "./BodyGeneration/types/generation.types";
export * from "./title/types/title.types";

export interface GeneratedPostMeta {
  pillar: PostType;
  anchorId: string;
  topic: string | null;
  format: string | null;
  // FK на PipelineRun (корень прогона). null для retrieve-only/ручных прогонов.
  pipelineRunId?: string | null;
}

export interface PipelineDeps {
  pickAnchor?: (pillar: Pillar) => Promise<string>;
  retrieve?: (input: { anchorId: string; trace?: boolean }) => Promise<BundleResult>;
  eval?: (result: BundleResult, trace: Trace | null, pipelineRunId?: string | null) => Promise<unknown>;
  createRun?: (meta: { pillar: Pillar; anchorId: string }) => Promise<string>;
  updateRun?: (
    id: string,
    patch: { status?: "pending" | "retrieved" | "evaluated" | "generated" | "failed"; error?: string | null; topic?: string | null; format?: string | null },
  ) => Promise<void>;
  saveBundle?: (pipelineRunId: string, bundle: BundleResult) => Promise<void>;
  collectPromptFiles?: () => Promise<{ name: string; version: string }[]>;
  chat?: ChatFn;
  generateBody?: (input: GenerationInput, deps?: GenerateBodyDeps) => Promise<BodyResult>;
  generateTitle?: GenerateTitleFn;
  loadTitleFiles?: () => Promise<Map<string, string>>;
  save?: (meta: GeneratedPostMeta, result: GenerationResult) => Promise<string>;
}

export interface PipelineOutput {
  id: string;
  anchorId: string;
  pillar: Pillar;
  topic: string | null;
  format: string | null;
  result: GenerationResult;
}