// Типы сервиса версионирования промптов (PromptRevision + рабочие таблицы).
export type PromptRegistry = "generation" | "validation";

export type PromptChangeSource = "seed" | "manual" | "learning";

export type PromptSwitchAction = "rolled_back" | "activated_via_rollback" | "restored";

export interface PromptSwitchEvent {
  action: PromptSwitchAction;
  fromVersion?: number;
  toVersion?: number;
  reason?: string;
  at: string;
}

export interface PromptFileDefinition {
  registry: PromptRegistry;
  name: string;
  path: string;
  order: number;
}

export interface DraftAngle {
  id: string;
  pillars: readonly ("PROOF" | "METHOD" | "TRUST" | "HUMAN")[];
  instruction: string;
}

export interface BasePromptSections {
  role: string;
  output: string;
}

export interface UpdatePromptOptions {
  changeSource: PromptChangeSource;
  comment?: string;
  order?: number;
  forceRestore?: boolean;
  skipValidation?: boolean;
}

export type UpdatePromptResult =
  | { status: "unchanged"; version: number; revisionId: string }
  | { status: "created"; version: number; revisionId: string; baseVersion: number | null }
  | { status: "restored"; version: number; revisionId: string; fromVersion: number };

export interface RollbackPromptOptions {
  targetVersion?: number;
  oneStepBack?: boolean;
  reason: string;
}

export type RollbackPromptResult =
  | { status: "unchanged"; version: number; revisionId: string }
  | { status: "rolled_back"; fromVersion: number; toVersion: number; revisionId: string };

export interface PromptRevisionRecord {
  id: string;
  registry: PromptRegistry;
  name: string;
  version: number;
  baseVersion: number | null;
  text: string;
  contentHash: string;
  diffFromPrev: string | null;
  changeSource: string;
  comment: string | null;
  switchEvents: PromptSwitchEvent[] | null;
}

export interface WorkingPromptRow {
  id: string;
  name: string;
  text: string;
  fileVersion: string;
  order: number | null;
  activeRevisionId: string | null;
}

// Абстракция транзакционного хранилища для тестируемости инвариантов PromptRevision без БД.
export interface PromptRevisionTx {
  lockWorkingRow(registry: PromptRegistry, name: string): Promise<WorkingPromptRow | null>;
  findRevisionById(id: string): Promise<PromptRevisionRecord | null>;
  findRevisionByHash(registry: PromptRegistry, name: string, contentHash: string): Promise<PromptRevisionRecord | null>;
  findRevisionByVersion(registry: PromptRegistry, name: string, version: number): Promise<PromptRevisionRecord | null>;
  getMaxVersion(registry: PromptRegistry, name: string): Promise<number>;
  createRevision(data: Omit<PromptRevisionRecord, "id">): Promise<PromptRevisionRecord>;
  updateRevisionSwitchEvents(id: string, switchEvents: PromptSwitchEvent[]): Promise<void>;
  upsertWorkingRow(
    registry: PromptRegistry,
    data: { name: string; text: string; fileVersion: string; activeRevisionId: string; order?: number },
  ): Promise<void>;
  updateWorkingRowOrder(registry: PromptRegistry, name: string, order: number): Promise<void>;
}

export interface PromptRevisionStore {
  transaction<T>(fn: (tx: PromptRevisionTx) => Promise<T>): Promise<T>;
}
