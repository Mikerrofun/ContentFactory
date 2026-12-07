// Prisma-ошибки «родитель удалён»: P2025 (запись не найдена) и P2003 (нарушение FK).
// Возникают, когда пользователь снял карточку прогона (DELETE PipelineRun) во время
// фонового прогона: артефакты писать некуда, но ронять пайплайн из-за этого не нужно.
export function isMissingParentError(e: unknown): boolean {
  const code = (e as { code?: string }).code;
  return code === "P2025" || code === "P2003";
}
