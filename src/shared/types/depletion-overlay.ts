// Чистый контракт наложения pending-износа и cooldown (без импортов БД/Prisma).
// Используется retrieval, pickAnchorByPillar и pipeline без зависимости от features/depletion.
export interface DepletionOverlay {
  lockedAnchorIds: Set<string>;
  softCooldownAnchorIds: Set<string>;
  cooldownCoreIds: Set<string>;
  cooldownSpiceIds: Set<string>;
  donorPenalty: Map<string, number>;
}
