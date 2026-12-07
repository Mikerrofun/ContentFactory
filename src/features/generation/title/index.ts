// Публичный API title-шага.
export { generateTitle, validateTitle } from "./lib/title";
export { loadTitleFiles, loadTitleFileRefs } from "./lib/title-files";
export { assembleTitlePrompt, buildTitleSections } from "./prompt/title-assemble";
export * from "./config/title.config";
export type { GenerateTitleFn, TitleInput, TitleOutput } from "./types/title.types";