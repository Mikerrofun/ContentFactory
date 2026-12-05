// Контракты cleaner-шага (G2).
import type { ChatFn, ChatMessage } from "../../../BodyGeneration/lib/chat-types";

export interface CleanerDeps {
  // Читает уже записанный promptDraft из GeneratedPost (не собирает промпт заново).
  loadPromptDraft?: (generatedPostId: string) => Promise<string>;
  loadCleanerPrompt?: () => Promise<string>;
  chat: ChatFn;
}

export type CleanerFn = (generatedPostId: string, chat: ChatFn) => Promise<string>;

export interface CleanerMessageInput {
  assembled: string;
  cleanerPrompt: string;
  error: string | null;
}

export type BuildCleanerMessages = (input: CleanerMessageInput) => ChatMessage[];