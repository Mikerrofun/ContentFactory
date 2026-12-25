// Типы мок-данных вкладки «Самообучение» (правила, предложения по промптам, эпизоды).

export type RuleStatus = "candidate" | "active" | "veto";

export interface MockRule {
  id: string;
  title: string;
  zone: string;
  support: number;
  conflict: number;
  status: RuleStatus;
  updatedAt: string;
  example: string;
  vetoReason?: string;
}

export interface PromptDiffLine {
  kind: "add" | "remove" | "context";
  text: string;
}

export interface MockPromptProposal {
  id: string;
  prompt: string;
  status: "pending";
  support: number;
  author: string;
  expectedEffect: string;
  diff: PromptDiffLine[];
}

export interface MockPromptRevision {
  id: string;
  prompt: string;
  version: string;
  status: "approved" | "rolled_back";
  date: string;
  note: string;
}

export interface MockEpisode {
  id: string;
  date: string;
  post: string;
  rank: 1 | 2 | 3;
  editPct: number;
  zones: string[];
}

export interface LearningMock {
  rules: MockRule[];
  proposals: MockPromptProposal[];
  revisions: MockPromptRevision[];
  episodes: MockEpisode[];
}
