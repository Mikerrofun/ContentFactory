// Типы полного пайплайна (retrieve → eval → body → title → persist).
import type { BundleResult, Trace } from "@/features/retrieval";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type {
  BodyResult,
  GenerateBodyDeps,
  GeneratedPostMeta,
  GenerationInput,
  GenerationResult,
  Pillar,
} from "@/features/generation/BodyGeneration/types/generation.types";
import type { GenerateTitleFn } from "@/features/generation/title/types/title.types";

export type { Pillar } from "@/features/generation/BodyGeneration/types/generation.types";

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