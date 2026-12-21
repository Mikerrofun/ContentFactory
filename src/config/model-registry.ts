// Совместимость: реестр base переехал в единый src/config/model-profiles.ts.
// Файл оставлен тонким реэкспортом, чтобы старые импорты продолжали работать.
export {
  MODEL_REGISTRY,
  getCase,
  getPrimary,
  getFallback,
  type CaseSpec,
  type ModelSpec,
  type ModelCase,
  type ProviderRoute,
} from "./model-profiles";
