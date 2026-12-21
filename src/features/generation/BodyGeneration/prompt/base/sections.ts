// Код-генерируемые секции промпта: 00 ROLE, 01 BUNDLE, 09 OUTPUT.
// Статические секции (02–07) грузятся из БД и объединяются в assemble.
import type { GenerationInput, PromptSection } from "../../types/generation.types";
import { SECTION_HEADERS, SECTION_JOIN } from "../../config/generation.config";

export function roleSection(input: GenerationInput): PromptSection {
  const styleLine = "Стиль: для выбранного пиллара в PILLARS есть примеры стиля — абстракции подачи. Выбери одно направление, их комбинацию или нестандартный собственный заход под якорь; буквенные форматы и линейные схемы не навязываются.";
  const body = [
    "Ты — автор Telegram-постов. Пишешь как живой человек для аудитории 40–65.",
    "Главный страх аудитории: «не справлюсь — не освою».",
    "",
    "Задача: написать ОДИН сырой пост, раскрывающий ЯКОРЬ из секции 01 (главный источник). Бандл фактуры — поддержка: тему и сюжет якоря не подменяй, но используй проверенные факты, цифры и короткие примеры оттуда для усиления главной мысли якоря (чужую историю не выдавай за опыт героя). Факты и примеры, которых нет ни в якоре, ни в бандле, не выдумывай.",
    "Заголовок НЕ пишем — он генерируется отдельным шагом. Только тело поста.",
    `Пиллар: ${input.pillar}.`,
    styleLine,
    `Описание/тема: ${input.description}`,
    "",
    "Правила: одна главная мысль; подача и финал — по выбранному стилю и якорю, без навязанного урока. Без выдуманных фактов/цифр. Без гарантий.",
    "Ссылки и служебные техпометки источника ((puzat.ru), (страница кейса), (Пузат), (по интервью), таймкоды) в текст поста не переносить — нужен живой текст, а не справочник.",
    "Приоритет правил: красные линии и запреты из секции 02 (GUARDRAILS) имеют высший приоритет над любыми стилистическими рекомендациями и примерами; при этом сильная живая подача, эмоция и уверенность в конкретных шагах разрешены, пока не обещают результат и не додумывают факты.",
  ].join("\n");
  return { id: "00", header: SECTION_HEADERS["00"], source: "role", body };
}

export function bundleSection(input: GenerationInput): PromptSection {
  const { bundle } = input;
  const anchor = bundle.anchor;
  // Якорь живёт ровно один раз — первым блоком внутри bundle.context (retrieval,
  // заголовок «ГЛАВНЫЙ ИСТОЧНИК»). Здесь его НЕ повторяем, иначе дубль в секции 01.
  // Отклонение от буквального плана: каноничное вхождение — в retrieval, а не здесь.
  const body = [
    anchor.profile.topic ? `Тема: ${anchor.profile.topic}` : "",
    "",
    "Фактура-бандл (доноры, факты, эталоны, морф-шаблоны, язык аудитории):",
    bundle.context,
    bundle.truncated ? "\n[бандл обрезан по бюджету]" : "",
  ]
    .filter(Boolean)
    .join("\n");
  return { id: "01", header: SECTION_HEADERS["01"], source: "bundle", body };
}

export function outputSection(): PromptSection {
  return {
    id: "09",
    header: SECTION_HEADERS["09"],
    source: "output",
    body: [
      "Верни СЫРОЙ пост (без markdown-обёрток и пояснений).",
      "Текст короткими абзацами, с воздухом.",
    ].join("\n"),
  };
}

export function staticSection(id: string, sources: string[], bodies: string[]): PromptSection {
  const body = bodies.filter((b) => b && b.trim().length > 0).join(SECTION_JOIN);
  return { id, header: SECTION_HEADERS[id], source: sources.join("+"), body };
}
