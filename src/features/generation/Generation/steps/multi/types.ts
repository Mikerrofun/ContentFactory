// Контракты multi-gen (G3).
import type { ChatMessage, ChatResult } from "../../../BodyGeneration/lib/chat-types";
import type { Pillar } from "../../../BodyGeneration/types/generation.types";
import type { Draft } from "../../types/generation-flow.types";

// Чат с заданной температурой (для слотов G3) и опциональной меткой слота ("1"/"2"/"3").
export type ChatTempFn = (messages: ChatMessage[], temperature: number, slotLabel?: Draft["label"]) => Promise<ChatResult>;

// pillar — фильтр углов (восприимчивость к типу поста); seed — детерминированная ротация (обычно generatedPostId).
export type GenerateDraftsFn = (cleanPrompt: string, chatTemp: ChatTempFn, pillar: Pillar, seed?: string) => Promise<Draft[]>;

export type { Draft };
