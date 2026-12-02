// Типы pipeline (вход/выход/DI). Общие контракты — в types/generation.types.
import type { BundleResult, Trace } from "@/features/retrieval";
import type { GenerateDeps, GenerationInput, GenerationResult, Pillar, PostType } from "./types/generation.types";

export * from "./types/generation.types";

export interface GeneratedPostMeta {
  pillar: PostType;
  anchorId: string;
  topic: string | null;
  format: string | null;
}

export interface PipelineDeps {
  pickAnchor?: (pillar: Pillar) => Promise<string>;
  retrieve?: (input: { anchorId: string; trace?: boolean }) => Promise<BundleResult>;
  eval?: (result: BundleResult, trace: Trace | null) => Promise<unknown>;
  generate?: (input: GenerationInput, deps?: GenerateDeps) => Promise<GenerationResult>;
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