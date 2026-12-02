// Шаг генерации заголовка: отдельный LLM-вызов после тела.
// Правила — из TitleSpec; ≤60 символов, fallback на первую строку тела.
import { TITLE_MAX_CHARS } from "../config/generation.config";
import type { BundleResult } from "@/features/retrieval";
import type { ChatFn } from "./chat-types";
import type { Pillar, PostType } from "../types/generation.types";

export interface TitleInput {
  topic: string | null;
  pillar: Pillar;
  type: PostType;
  format: string | null;
  body: string;
  bundle: BundleResult;
}

export interface TitleOutput {
  title: string;
  body: string; // тело без дублирующей первой строки
}

export type GenerateTitleFn = (input: TitleInput, chat: ChatFn) => Promise<TitleOutput>;

// Вырезает секцию best-эталона из context (по заголовку assemble), только заголовки постов.
function extractBestSection(context: string): string {
  const start = context.indexOf("## Эталон стиля");
  if (start === -1) return "";
  const rest = context.slice(start);
  const next = rest.indexOf("\n## ", 1);
  return (next === -1 ? rest : rest.slice(0, next)).trim();
}

// Обрезка ≤60 по границе слова, не рвём эмодзи (режем по код-поинтам).
function clampTitle(raw: string): string {
  const clean = raw.replace(/^["'«»\s]+|["'«»\s]+$/g, "").replace(/\s+/g, " ").trim();
  const chars = Array.from(clean);
  if (chars.length <= TITLE_MAX_CHARS) return clean;
  let cut = chars.slice(0, TITLE_MAX_CHARS).join("");
  const lastSpace = cut.lastIndexOf(" ");
  if (lastSpace > TITLE_MAX_CHARS * 0.6) cut = cut.slice(0, lastSpace);
  return cut.trim();
}

function buildMessages(input: TitleInput): Array<{ role: "system" | "user"; content: string }> {
  const best = extractBestSection(input.bundle.context);
  const system = [
    "Ты — автор Telegram-постов Романа Пузата. Придумай ОДИН заголовок к посту.",
    `Заголовок ≤${TITLE_MAX_CHARS} символов, первая строка поста.`,
    "Правила: хук/выгода/конкретика; без воды и штампов; без гарантий/давления/кликбейта; эмодзи 0–1; в голосе Романа (просто, прямо).",
    `Тип: ${input.type}; пиллар: ${input.pillar}${input.format ? `; формат ${input.format}` : ""}.`,
    "Не дублируй первую строку тела — заголовок должен вынести её или задать крючок.",
    best ? `Примеры стиля заголовков (только заголовки, не копировать дословно):\n${best}` : "",
    "Верни ТОЛЬКО строку заголовка, без кавычек и пояснений.",
  ]
    .filter(Boolean)
    .join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: input.body },
  ];
}

export const generateTitle: GenerateTitleFn = async (input, chat) => {
  const llm = await chat(buildMessages(input));
  const title = clampTitle(llm.text);

  if (title.length > 0) {
    // Если тело начинается с этого же заголовка — убираем дубль.
    const body = input.body.replace(new RegExp(`^\\s*${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*`), "").trim();
    return { title, body: body || input.body };
  }

  // Fallback: первая строка тела (≤60), убираем её из тела.
  const lines = input.body.split("\n");
  const firstIdx = lines.findIndex((l) => l.trim().length > 0);
  if (firstIdx === -1) return { title: "", body: input.body };
  const first = lines[firstIdx].trim();
  const title2 = clampTitle(first);
  const rest = lines.slice(firstIdx + 1).join("\n").trim();
  return { title: title2, body: rest || input.body };
};