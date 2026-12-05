// Типы полного пайплайна (retrieve → eval → Generation → persist).
import type { BundleResult, Trace } from "@/features/retrieval";
import type { ChatFn } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { GeneratedPostMeta, GenerationResult, Pillar } from "@/features/generation/BodyGeneration/types/generation.types";
import type { RunGenerationInput, RunGenerationOutput } from "@/features/generation/Generation";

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
  chat?: ChatFn;
  runGeneration?: (input: RunGenerationInput, deps?: import("@/features/generation/Generation/types/generation-flow.types").GenerationDeps) => Promise<RunGenerationOutput>;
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