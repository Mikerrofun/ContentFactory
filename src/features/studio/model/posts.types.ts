// Типы мок-данных вкладки «Посты» (недельный выпуск 7 слотов × 3 варианта).
export type PillarId = "PROOF" | "METHOD" | "TRUST" | "HUMAN";

export const POST_PILLAR_LABELS: Record<PillarId, string> = {
  PROOF: "PROOF · Доказательства",
  METHOD: "METHOD · Метод",
  TRUST: "TRUST · Доверие",
  HUMAN: "HUMAN · Человек",
};

export type PostSlotStatus = "review" | "approved" | "generating";

export interface PostVariant {
  rank: 1 | 2 | 3;
  title: string;
  angle: string;
  modelProfile: string;
  judgeScore: number;
}

export interface PostSlot {
  id: string;
  day: string;
  date: string;
  pillar: PillarId;
  topic: string;
  status: PostSlotStatus;
  variants: PostVariant[];
  approvedRank?: 1 | 2 | 3;
  note?: string;
  progress?: { label: string; pct: number };
}

export interface PostsWeek {
  label: string;
  range: string;
  slots: PostSlot[];
}

export interface ArchiveRow {
  week: string;
  approved: number;
  rejected: number;
  avgEditPct: number;
}

export interface PostsMock {
  week: PostsWeek;
  archive: ArchiveRow[];
}
