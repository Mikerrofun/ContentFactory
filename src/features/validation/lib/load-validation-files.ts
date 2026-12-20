// Загрузка промпт-файлов валидации из ValidationFiles (зеркало loadRules/loadTitleFiles).
// Рантайм берёт промпт ТОЛЬКО отсюда: колонка text целиком становится system-сообщением,
// fileVersion уходит как promptVersion в каждый паспорт. Локальный .md — только источник сида.
import { getValidationFile } from "@/shared/lib/prompt-cache";

export interface ValidationFile {
  text: string;
  version: string;
}

export async function loadValidationFile(name: string): Promise<ValidationFile> {
  const row = await getValidationFile(name);
  if (!row) throw new Error(`Промпт-файл валидации ${name} не найден в БД (ValidationFiles)`);
  return { text: row.text, version: row.fileVersion };
}
