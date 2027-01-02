// Клиент-безопасный манифест профилей для UI (RunLauncher): всё выводится
// из единого src/config/model-profiles.ts — ничего не копируется вручную.
import {
  DRAFT_SLOTS,
  MODEL_CASES,
  MODEL_PROFILES,
  MODEL_PROFILE_IDS,
  NON_CHAT_MODELS,
  NON_CHAT_MODEL_KINDS,
  type DraftSlot,
  type ModelCase,
  type ModelProfileDefinition,
  type ModelProfileId,
  type NonChatModelKind,
  type ProfileCaseChain,
  type ProviderRoute,
} from "./model-profiles";

// Человеческие названия кейсов для карточки профиля.
export const CASE_STAGE_LABELS: Record<ModelCase, string> = {
  chunking: "Chunking",
  retrieve: "Eval · EvalKit",
  generation: "Judge · G4/G5",
  judge_summary: "Judge · summary победителя",
  drafts: "Drafts · G3 ×3",
  cleaner: "Cleaner · G2",
  title: "Title",
  analyst: "Validation · аналитик",
  groundedness: "Validation · groundedness",
  groundedness_ensemble_b: "Validation · groundedness (B)",
  compliance: "Validation · compliance",
  compliance_ensemble_b: "Validation · compliance (B)",
  voice_tone: "Validation · voice/tone",
  voice_tone_ensemble_b: "Validation · voice/tone (B)",
  ai_tells: "Validation · AI-tells",
  ai_tells_ensemble_b: "Validation · AI-tells (B)",
  structure: "Validation · structure",
  structure_ensemble_b: "Validation · structure (B)",
  synthesizer: "Validation · синтезатор",
  regenerator: "Regeneration",
  punctuation: "Punctuation",
  depletion_facts: "Depletion · факты и чекер",
};

export interface ProfileCardChainGroup {
  stages: string[];
  chain: string[];
}

export interface ProfileCardTariff {
  model: string;
  inputPricePerMTok: number;
  outputPricePerMTok: number;
}

export interface ProfileCardView {
  destination: string;
  chainGroups: ProfileCardChainGroup[];
  fallbackNote?: string;
  tariffs: ProfileCardTariff[];
  restStages: string;
  priceNote?: string;
}

export interface ModelProfileView {
  id: ModelProfileId;
  label: string;
  hint: string;
  card: ProfileCardView | null;
}

function describeCaseChains(modelCase: ModelCase, entry: ProfileCaseChain): ProfileCardChainGroup[] {
  const baseLabel = CASE_STAGE_LABELS[modelCase];
  const slots = entry.slots ? DRAFT_SLOTS.filter((slot) => entry.slots?.[slot]) : [];
  if (slots.length === 0) {
    return [{ stages: [baseLabel], chain: [...entry.models] }];
  }
  const byChain = new Map<string, DraftSlot[]>();
  for (const slot of slots) {
    const chain = entry.slots?.[slot] ?? entry.models;
    const key = JSON.stringify(chain);
    const slotList = byChain.get(key) ?? [];
    slotList.push(slot);
    byChain.set(key, slotList);
  }
  return [...byChain.entries()].map(([key, slotList]) => ({
    stages: [
      slotList.length === slots.length ? baseLabel : `${baseLabel} · слот ${slotList.join(", ")}`,
    ],
    chain: JSON.parse(key) as string[],
  }));
}

function buildChainGroups(profile: ModelProfileDefinition): ProfileCardChainGroup[] {
  const groups = new Map<string, ProfileCardChainGroup>();
  for (const modelCase of MODEL_CASES) {
    const entry = profile.cases[modelCase];
    if (!entry) continue;
    for (const item of describeCaseChains(modelCase, entry)) {
      const key = JSON.stringify(item.chain);
      const existing = groups.get(key);
      if (existing) {
        for (const stage of item.stages) {
          if (!existing.stages.includes(stage)) existing.stages.push(stage);
        }
      } else {
        groups.set(key, { stages: [...item.stages], chain: item.chain });
      }
    }
  }
  return [...groups.values()];
}

function buildTariffs(profile: ModelProfileDefinition, chainGroups: ProfileCardChainGroup[]): ProfileCardTariff[] {
  const seen = new Set<string>();
  const tariffs: ProfileCardTariff[] = [];
  for (const group of chainGroups) {
    for (const modelId of group.chain) {
      if (seen.has(modelId)) continue;
      seen.add(modelId);
      const pricing = profile.models[modelId]?.pricing;
      if (!pricing) continue;
      tariffs.push({
        model: modelId,
        inputPricePerMTok: pricing.inputPricePerMTok,
        outputPricePerMTok: pricing.outputPricePerMTok,
      });
    }
  }
  return tariffs;
}

function buildProfileView(id: ModelProfileId): ModelProfileView {
  const profile = MODEL_PROFILES[id];
  if (!profile.card.show) {
    return { id, label: profile.label, hint: profile.hint, card: null };
  }
  const chainGroups = buildChainGroups(profile);
  return {
    id,
    label: profile.label,
    hint: profile.hint,
    card: {
      destination: profile.card.destination,
      chainGroups,
      fallbackNote: profile.card.fallbackNote,
      tariffs: buildTariffs(profile, chainGroups),
      restStages: profile.card.restStages,
      priceNote: profile.card.priceNote,
    },
  };
}

export const MODEL_PROFILE_MANIFEST: readonly ModelProfileView[] = MODEL_PROFILE_IDS.map(buildProfileView);

// Read-only манифест не-чат моделей (/embeddings, /rerank) без имён env-ключей.
export interface NonChatModelView {
  readonly id: NonChatModelKind;
  readonly endpoint: "/embeddings" | "/rerank";
  readonly models: readonly string[];
  readonly tariffs: readonly ProfileCardTariff[];
  readonly providers: Readonly<Record<string, ProviderRoute>>;
  readonly timeoutMs: number;
  readonly maxAttemptsPerModel: number;
  readonly allowModelFallback: boolean;
}

function buildNonChatModelView(kind: NonChatModelKind): NonChatModelView {
  const spec = NON_CHAT_MODELS[kind];
  const tariffs: ProfileCardTariff[] = [];
  const providers: Record<string, ProviderRoute> = {};
  for (const modelId of spec.models) {
    const meta = spec.modelsMeta[modelId];
    if (meta?.pricing) {
      tariffs.push({
        model: modelId,
        inputPricePerMTok: meta.pricing.inputPricePerMTok,
        outputPricePerMTok: meta.pricing.outputPricePerMTok,
      });
    }
    if (meta?.provider) {
      providers[modelId] = {
        order: [...meta.provider.order],
        allow_fallbacks: meta.provider.allow_fallbacks,
      };
    }
  }
  return {
    id: spec.id,
    endpoint: spec.endpoint,
    models: [...spec.models],
    tariffs,
    providers,
    timeoutMs: spec.timeoutMs,
    maxAttemptsPerModel: spec.maxAttemptsPerModel,
    allowModelFallback: spec.allowModelFallback,
  };
}

export const NON_CHAT_MODEL_MANIFEST: readonly NonChatModelView[] =
  NON_CHAT_MODEL_KINDS.map(buildNonChatModelView);
