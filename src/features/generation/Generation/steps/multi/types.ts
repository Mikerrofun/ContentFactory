// Контракты multi-gen (G3).
import type { ChatMessage, ChatResult } from "../../../BodyGeneration/lib/chat-types";
import type { Draft } from "../../types/generation-flow.types";

// Чат с заданной температурой (для слотов G3).
export type ChatTempFn = (messages: ChatMessage[], temperature: number) => Promise<ChatResult>;

export type GenerateDraftsFn = (cleanPrompt: string, chatTemp: ChatTempFn) => Promise<Draft[]>;

export type { Draft };