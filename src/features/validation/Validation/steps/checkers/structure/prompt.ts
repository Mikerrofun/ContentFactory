// Сборка user-сообщения structure: шапка + пост с [Pn] + ПОЛНЫЙ паспорт аналитика БЕЗ бандла.
// System собирает раннер (base субагентов + этот промт, две части); здесь только user.
// Паспорт подаётся целиком без обрезки полей (решение владельца 16.12.2026, StructureAgentPlan §2):
// навигация и вспомогательный материал, а не основание (находка — по цитате из поста;
// при расхождении паспорта с текстом верить тексту — промт §3.2).
// Заголовка нет сознательно; блок title паспорта в user не входит.
import { formatParagraphTag, formatParagraphTags, numberParagraphs } from "../../analyst/metrics";
import type { ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { StructureInput } from "./types";

export function buildStructureMessages(input: StructureInput, lastError: string | null): ChatMessage[] {
  const body = numberParagraphs(input.text);

  const header: string[] = [];
  if (input.pillar) header.push(`Пиллар: ${input.pillar}`);
  if (input.topic) header.push(`Тема: ${input.topic}`);
  if (input.format) header.push(`Формат: ${input.format}`);

  const passport = input.passport;
  // paragraphs[] (index уже 1-based из analyst/validate.ts) — карта блоков и заявленных стыковок (опоры С01/С08).
  const paraMap = passport.paragraphs
    .map(
      (p) =>
        `[P${p.index}] функция: ${p.function}${p.linkToNeighbor ? `; связь с соседом: ${p.linkToNeighbor}` : ""}; символов: ${p.chars}`,
    )
    .join("\n");
  const claims = passport.claims
    .map((c) => `${c.id} [${c.type}] ${formatParagraphTag(c.paragraphIndex)} «${c.quote}» — ${c.text}`)
    .join("\n");
  const numbers = passport.numbers
    .map((n) => `${n.kind} ${formatParagraphTag(n.paragraphIndex)} «${n.value}» — «${n.quote}»`)
    .join("\n");
  // Timeline: kind sequence/cause — подсказки заявленного порядка/причинности (С01); marker — контекст.
  const timeline = passport.timeline
    .map((t) => `${t.kind} ${formatParagraphTag(t.paragraphIndex)}: ${t.quotes.map((q) => `«${q}»`).join(", ")}`)
    .join("\n");
  // Repetitions: kind fact — навигация для поиска повторов (С05); остальные виды — контекст, не основание.
  const repetitions = passport.repetitions
    .map((r) => `${r.kind} ${formatParagraphTags(r.paragraphIndexes)}: ${r.quotes.map((q) => `«${q}»`).join(", ")}`)
    .join("\n");
  const voiceObservations = passport.voiceObservations
    .map((v) => `${v.tag} ${formatParagraphTag(v.paragraphIndex)}: «${v.quote}»`)
    .join("\n");
  // transitions.openings/finale — подсказки начал и финальных ходов (С03/С04/С06).
  const openings = passport.transitions.openings.map((o) => `«${o}»`).join("\n");
  const finale = passport.transitions.finale.map((f) => `«${f}»`).join("\n");
  // suspicious[] — приоритет проверки (только если непуст), не основание находки.
  const suspicious = (passport.suspicious ?? [])
    .map((s) => `${formatParagraphTag(s.paragraphIndex)} «${s.quote}» — ${s.reason}`)
    .join("\n");
  const suspiciousSection = suspicious
    ? ["Подозрительные места (suspicious):", suspicious, ""]
    : [];
  // Кодовые метрики целиком (сигналы внимания, не основания): paragraphs[].chars — длинный блок проверяем внимательнее.
  const m = passport.metrics;
  const metrics = [
    `textLen: ${m.textLen}`,
    `paragraphCount: ${m.paragraphCount}`,
    `paragraphs[].chars: ${m.paragraphs.map((p) => p.chars).join(", ")}`,
    `avgSentenceWords: ${m.avgSentenceWords}`,
    `longSentenceShare: ${m.longSentenceShare}`,
    `antiCount: ${m.antiCount}`,
    `bioCount: ${m.bioCount}`,
    `emotionalCount: ${m.emotionalCount}`,
    `fearClosedCount: ${m.fearClosedCount}`,
    `fearClosed: ${m.fearClosed.join(", ") || "(нет)"}`,
    `dashDensity: ${m.dashDensity}`,
  ].join("\n");

  const user = [
    ...header,
    "",
    "ТЕКСТ ПОСТА:",
    body,
    "",
    "ПАСПОРТ (разбор аналитика целиком; навигация, а не основание; при расхождении с текстом верить тексту поста):",
    `Сводка: ${passport.summary}`,
    "",
    "Абзацы (paragraphs):",
    paraMap || "(карты абзацев нет)",
    "",
    "Утверждения (claims):",
    claims || "(реестр пуст)",
    "",
    "Числа (numbers):",
    numbers || "(реестр пуст)",
    "",
    "Временная шкала (timeline):",
    timeline || "(временных маркеров нет)",
    "",
    "Повторы (repetitions):",
    repetitions || "(повторов нет)",
    "",
    "Наблюдения аналитика (voiceObservations):",
    voiceObservations || "(наблюдений нет)",
    "",
    "Переходы (transitions):",
    "Открытия:",
    openings || "(открытий нет)",
    "Финалы:",
    finale || "(финалов нет)",
    "",
    ...suspiciousSection,
    "Кодовые метрики (metrics; сигналы внимания, не основания):",
    metrics,
    "",
    lastError
      ? `Предыдущая попытка невалидна: ${lastError}\nВерни один строгий JSON-объект {checkerId, issues[]} по контракту чекера.`
      : 'Проверь пост по реестру маркеров С01–С08 и верни один строгий JSON-объект {checkerId: "structure", issues[]} по контракту.',
  ].join("\n");

  return [{ role: "user", content: user }];
}
