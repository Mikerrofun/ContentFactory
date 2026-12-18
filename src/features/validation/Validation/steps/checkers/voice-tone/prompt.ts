// Сборка user-сообщения voice_tone: шапка + пост с [Pn] + компактный паспорт БЕЗ бандла.
// System собирает раннер (base субагентов + этот промт, две части); здесь только user.
// Паспорт подаётся компактно, как у соседей, плюс голосовые опоры: voiceObservations[]
// и transitions — навигация по местам, а не основание (находка — по цитате из поста).
// Заголовок и кодовые метрики паспорта в user не входят.
import { formatParagraphTag, numberParagraphs } from "../../analyst/metrics";
import type { ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { VoiceToneInput } from "./types";

export function buildVoiceToneMessages(input: VoiceToneInput, lastError: string | null): ChatMessage[] {
  const body = numberParagraphs(input.text);

  const header: string[] = [];
  if (input.pillar) header.push(`Пиллар: ${input.pillar}`);
  if (input.topic) header.push(`Тема: ${input.topic}`);
  if (input.format) header.push(`Формат: ${input.format}`);

  const passport = input.passport;
  const claims = passport.claims
    .map((c) => `${c.id} [${c.type}] ${formatParagraphTag(c.paragraphIndex)} «${c.quote}» — ${c.text}`)
    .join("\n");
  const numbers = passport.numbers
    .map((n) => `${n.kind} ${formatParagraphTag(n.paragraphIndex)} «${n.value}» — «${n.quote}»`)
    .join("\n");
  const voiceObservations = passport.voiceObservations
    .map((v) => `${v.tag} ${formatParagraphTag(v.paragraphIndex)}: «${v.quote}»`)
    .join("\n");
  const openings = passport.transitions.openings.map((o) => `«${o}»`).join("\n");
  const finale = passport.transitions.finale.map((f) => `«${f}»`).join("\n");
  const suspicious = (passport.suspicious ?? [])
    .map((s) => `${formatParagraphTag(s.paragraphIndex)} «${s.quote}» — ${s.reason}`)
    .join("\n");
  // При пустом suspicious[] секцию целиком не выводим, чтобы не создавать негативный прайминг.
  const suspiciousSection = suspicious
    ? ["Подозрительные места (suspicious):", suspicious, ""]
    : [];

  const user = [
    ...header,
    "",
    "ТЕКСТ ПОСТА:",
    body,
    "",
    "ПАСПОРТ (разбор аналитика; при расхождении с текстом верить тексту поста):",
    `Сводка: ${passport.summary}`,
    "",
    "Утверждения (claims):",
    claims || "(реестр пуст)",
    "",
    "Числа (numbers):",
    numbers || "(реестр пуст)",
    "",
    "Наблюдения аналитика о голосе (voiceObservations):",
    voiceObservations || "(наблюдений нет)",
    "",
    "Переходы (transitions):",
    "Открытия:",
    openings || "(открытий нет)",
    "Финалы:",
    finale || "(финалов нет)",
    "",
    ...suspiciousSection,
    lastError
      ? `Предыдущая попытка невалидна: ${lastError}\nВерни один строгий JSON-объект {checkerId, issues[]} по контракту чекера.`
      : 'Проверь тон и формулировки поста по группам маркеров и верни один строгий JSON-объект {checkerId: "voice_tone", issues[]} по контракту.',
  ].join("\n");

  return [{ role: "user", content: user }];
}
