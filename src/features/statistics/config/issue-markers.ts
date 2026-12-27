// Клиент-безопасный справочник расшифровки маркеров валидации (M01..M22, C01..C08 и checker:severity).
// Не импортирует Prisma или Node-модули — безопасно используется в браузерных компонентах.

export type IssueCategory =
  | "ai_tells"
  | "structure"
  | "groundedness"
  | "compliance"
  | "voice_tone"
  | "other";

export interface DescribedIssueCode {
  code: string;
  title: string;
  checkerLabel: string;
  category: IssueCategory;
  severityLabel?: string;
}

export const ISSUE_CATEGORY_ORDER: readonly Exclude<IssueCategory, "other">[] = [
  "ai_tells",
  "structure",
  "groundedness",
  "compliance",
  "voice_tone",
];

export const ISSUE_CATEGORY_LABELS: Record<IssueCategory, string> = {
  ai_tells: "AI-маркеры",
  structure: "Структура",
  groundedness: "Фактология",
  compliance: "Комплаенс",
  voice_tone: "Голос",
  other: "Прочее",
};

// Официальные названия 22 маркеров из Validation_AI_Tells_Prompt.md.
export const AI_TELLS_MARKERS: Record<string, string> = {
  M01: "«Не X, а Y» — противопоставление ради веса",
  M02: "Концовка-пересказ и драматичный обрыв",
  M03: "Глубокомысленное изречение и пустое важное",
  M04: "Постановочный разгон и прочистка горла",
  M05: "Спор с несуществующим оппонентом и слои оговорок",
  M06: "Вымученная тройка",
  M07: "Повторяющиеся начала предложений",
  M08: "Тире как универсальный связующий элемент",
  M09: "Стаккато-фрагментация и «рывки»",
  M10: "Раздутая значимость",
  M11: "Ложная агентность (неживой субъект)",
  M12: "Избегание простых глаголов и «-ing»-подчёркивания",
  M13: "Расплывчатая связь и поверхностный анализ",
  M14: "Безымянный авторитет и неподкреплённый рейтинг",
  M15: "Элегантная вариация и синонимная карусель",
  M16: "Заезженные ИИ-слова (витринный словарь)",
  M17: "Generic и тест на замену (пустой универсальный абзац)",
  M18: "Временные цепочки и повторы-шаги",
  M19: "Циркулярность и дословные повторы формулировок",
  M20: "Остатки чата и служебные пометки LLM",
  M21: "Искусственная ИИ-эмфаза и перебор разговорных костылей",
  M22: "Рекламно-витринный язык описаний",
};

// Официальные названия 8 структурных маркеров из Validation_Structure_Prompt.md.
export const STRUCTURE_MARKERS: Record<string, string> = {
  C01: "Разрыв между фрагментами — не восстанавливается отношение",
  C02: "Потеря смысловой опоры — непонятная ссылка или неоднозначность",
  C03: "Незакрытая смысловая ветка — созданное ожидание потеряно",
  C04: "Конкурирующие закрывающие ходы — потеря точки завершения",
  C05: "Повтор факта без новой функции или смыслового прироста",
  C06: "Незавершённый финальный ход — смысловая зависимость без опоры",
  C07: "Перечень — не восстанавливается принцип объединения пунктов",
  C08: "Остановка смыслового развития — топтание блоков",
};

const SEVERITY_LABELS: Record<string, string> = {
  high: "критично",
  medium: "существенно",
  low: "локально",
};

const CHECKER_FALLBACK_TITLES: Record<
  Exclude<IssueCategory, "other">,
  Record<string, string>
> = {
  groundedness: {
    high: "Критическая фактическая ошибка или выдуманный факт",
    medium: "Неподтверждённый факт или расхождение с базой",
    low: "Неточность формулировки факта или детали",
  },
  compliance: {
    high: "Красная линия комплаенса (гарантия дохода, давление)",
    medium: "Рискованная формулировка или мягкое нарушение правил",
    low: "Незначительный риск по комплаенсу",
  },
  voice_tone: {
    high: "Грубый сбой голоса, тона или обращения",
    medium: "Канцелярит, сбой интонации или шаблонный призыв",
    low: "Лёгкое отклонение от авторской интонации",
  },
  ai_tells: {
    high: "Критический признак машинного текста (без номера маркера)",
    medium: "Признак машинного письма (без номера маркера)",
    low: "Локальный признак ИИ-стиля (без номера маркера)",
  },
  structure: {
    high: "Критический структурный разрыв (без номера маркера)",
    medium: "Нарушение структурной целостности (без номера маркера)",
    low: "Локальная структурная шероховатость (без номера маркера)",
  },
};

export function describeIssueCode(rawCode: string): DescribedIssueCode {
  const code = rawCode.trim();

  if (code in AI_TELLS_MARKERS) {
    return {
      code,
      title: AI_TELLS_MARKERS[code],
      checkerLabel: ISSUE_CATEGORY_LABELS.ai_tells,
      category: "ai_tells",
    };
  }

  if (code in STRUCTURE_MARKERS) {
    return {
      code,
      title: STRUCTURE_MARKERS[code],
      checkerLabel: ISSUE_CATEGORY_LABELS.structure,
      category: "structure",
    };
  }

  const colonIdx = code.indexOf(":");
  if (colonIdx > 0) {
    const checker = code.slice(0, colonIdx).trim();
    const severity = code.slice(colonIdx + 1).trim().toLowerCase();
    const severityLabel = SEVERITY_LABELS[severity];

    if (
      checker === "groundedness" ||
      checker === "compliance" ||
      checker === "voice_tone" ||
      checker === "ai_tells" ||
      checker === "structure"
    ) {
      const titles = CHECKER_FALLBACK_TITLES[checker];
      return {
        code,
        title: titles[severity] ?? titles.medium,
        checkerLabel: ISSUE_CATEGORY_LABELS[checker],
        category: checker,
        ...(severityLabel ? { severityLabel } : {}),
      };
    }

    return {
      code,
      title: `Замечание чекера ${checker}`,
      checkerLabel: checker,
      category: "other",
      ...(severityLabel ? { severityLabel } : {}),
    };
  }

  return {
    code,
    title: code || "Неизвестное замечание",
    checkerLabel: ISSUE_CATEGORY_LABELS.other,
    category: "other",
  };
}
