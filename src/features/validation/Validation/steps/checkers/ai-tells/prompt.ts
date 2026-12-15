// Сборка user-сообщения ai_tells: шапка + пост с [Pn] + компактный паспорт с опорами БЕЗ бандла.
// System собирает раннер (base субагентов + этот промт, две части); здесь только user.
// Опоры паспорта именно ai_tells (AiTellsAgentPlan §2): repetitions по видам,
// timeline[marker], voiceObservations, transitions, suspicious и кодовые метрики —
// навигация по местам, а не основание (находка — по цитате из поста).
// Заголовка нет сознательно; блок title паспорта в user не входит.
import { splitParagraphs } from "../../analyst/metrics";
import type { ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { AiTellsInput } from "./types";

export function buildAiTellsMessages(input: AiTellsInput, lastError: string | null): ChatMessage[] {
  const paragraphs = splitParagraphs(input.text);
  const body = paragraphs.map((p, i) => `[P${i + 1}] ${p}`).join("\n\n");

  const header: string[] = [];
  if (input.pillar) header.push(`Пиллар: ${input.pillar}`);
  if (input.topic) header.push(`Тема: ${input.topic}`);
  if (input.format) header.push(`Формат: ${input.format}`);

  const passport = input.passport;
  const claims = passport.claims
    .map((c) => `${c.id} [${c.type}] «${c.quote}» — ${c.text}`)
    .join("\n");
  const numbers = passport.numbers
    .map((n) => `${n.kind} «${n.value}» — «${n.quote}»`)
    .join("\n");
  // Timeline: kind marker — опора М18 (временные цепочки); sequence/cause — контекст.
  const timeline = passport.timeline
    .map((t) => `${t.kind} [P${t.paragraphIndex}]: ${t.quotes.map((q) => `«${q}»`).join(", ")}`)
    .join("\n");
  // Repetitions: kind — опора маркеров (time_marker — М18; circularity/formulation — М19;
  // fact/thought — только контекст, у ai_tells не оформляются).
  const repetitions = passport.repetitions
    .map((r) => `${r.kind} [P${r.paragraphIndexes.join(", P")}]: ${r.quotes.map((q) => `«${q}»`).join(", ")}`)
    .join("\n");
  const voiceObservations = passport.voiceObservations
    .map((v) => `${v.tag}: «${v.quote}»`)
    .join("\n");
  const openings = passport.transitions.openings.map((o) => `«${o}»`).join("\n");
  const finale = passport.transitions.finale.map((f) => `«${f}»`).join("\n");
  const suspicious = passport.suspicious
    .map((s) => `«${s.quote}» — ${s.reason}`)
    .join("\n");
  // Кодовые метрики (сигналы внимания, не основания): dashDensity -> М08, antiCount -> М12/М16/М17,
  // longSentenceShare -> перепроверка длинных предложений. Остальные поля metrics в user не подаём.
  const m = passport.metrics;
  const metrics = [
    `dashDensity: ${m.dashDensity}`,
    `antiCount: ${m.antiCount}`,
    `longSentenceShare: ${m.longSentenceShare}`,
  ].join("\n");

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
    "Подозрительные места (suspicious):",
    suspicious || "(подозрительных мест нет)",
    "",
    "Кодовые метрики (metrics; сигналы внимания, не основания):",
    metrics,
    "",
    lastError
      ? `Предыдущая попытка невалидна: ${lastError}\nВерни один строгий JSON-объект {checkerId, score, issues[]} по контракту чекера.`
      : 'Проверь пост по реестру маркеров машинного письма (М01–М20) и верни один строгий JSON-объект {checkerId: "ai_tells", score, issues[]} по контракту.',
  ].join("\n");

  return [{ role: "user", content: user }];
}
