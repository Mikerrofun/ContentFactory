// Универсальные сплиттеры и сплайсеры для секций 00..09 и блока якоря.
import { ANCHOR_MARKERS, SECTION_CLOSE, sectionOpenPrefix } from "@/shared/config/prompt-format.config";

export interface SplitAnchorResult {
  anchorPrefix: string; // от начала тела секции до ANCHOR_MARKERS.end включительно ("" если маркера нет)
  editableBundle: string; // всё после маркера конца якоря
}

function locateSectionBody(assembled: string, sectionId: string): { bodyStart: number; closeIdx: number } {
  const prefix = sectionOpenPrefix(sectionId);
  const openIdx = assembled.indexOf(prefix);
  if (openIdx < 0) throw new Error(`prompt-sections: секция ${sectionId} не найдена`);
  const tagEnd = assembled.indexOf(">", openIdx + prefix.length);
  if (tagEnd < 0) throw new Error(`prompt-sections: тег секции ${sectionId} не закрыт`);
  const bodyStart = tagEnd + 1;
  const closeIdx = assembled.indexOf(SECTION_CLOSE, bodyStart);
  if (closeIdx < 0) throw new Error(`prompt-sections: секция ${sectionId} не закрыта`);
  return { bodyStart, closeIdx };
}

// Извлекает тело любой секции (00..09) дословно (снимая служебные \n вокруг тегов).
export function extractSectionBody(assembled: string, sectionId: string): string {
  const { bodyStart, closeIdx } = locateSectionBody(assembled, sectionId);
  let body = assembled.slice(bodyStart, closeIdx);
  if (body.startsWith("\n")) body = body.slice(1);
  if (body.endsWith("\n")) body = body.slice(0, -1);
  if (!body.trim()) throw new Error(`prompt-sections: тело секции ${sectionId} пустое`);
  return body;
}

// Вставляет новое тело в указанную секцию (00..09); всё вне секции остаётся байт-в-байт.
export function spliceSectionBody(assembled: string, sectionId: string, newBody: string): string {
  const { bodyStart, closeIdx } = locateSectionBody(assembled, sectionId);
  return `${assembled.slice(0, bodyStart)}\n${newBody}\n${assembled.slice(closeIdx)}`;
}

// Отделяет неизменяемый префикс с якорем от редактируемой части бандла.
// Инвариант: anchorPrefix + editableBundle === bundleBody (байт-в-байт).
export function splitAnchorFromBundle(bundleBody: string): SplitAnchorResult {
  const endIdx = bundleBody.indexOf(ANCHOR_MARKERS.end);
  if (endIdx < 0) {
    return { anchorPrefix: "", editableBundle: bundleBody };
  }
  const splitPos = endIdx + ANCHOR_MARKERS.end.length;
  return {
    anchorPrefix: bundleBody.slice(0, splitPos),
    editableBundle: bundleBody.slice(splitPos),
  };
}
