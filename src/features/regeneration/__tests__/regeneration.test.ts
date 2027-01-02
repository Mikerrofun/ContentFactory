import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { ANCHOR_MARKERS } from "@/shared/config/prompt-format.config";
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import { buildMarkerRules } from "@/scripts/chunking/lib/markers/regex-markers";
import type { ChatFn, ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { SynthesizedIssue, ValidationSummary } from "@/features/validation/Validation/steps/synthesizer/types";
import { runPipeline } from "@/features/pipeline";
import type { BundleResult } from "@/features/retrieval";
import type { EvalResult } from "@/features/retrieval/eval/types";
import { extractEntryCost } from "@/shared/lib/costs";
import type { PipelineEvent } from "@/features/pipeline/events";
import {
  buildRegenerationMessages,
  checkRegenerationGuards,
  computeRegenerationDiff,
  parseRegeneratedPost,
  parseRegenerationOutput,
  prepareRegenerationInput,
  runRegeneration,
  selectRegenerationMode,
  type BestExample,
  type PersistRegenerationInput,
} from "../index";

const SAMPLE_POST = [
  "Друзья, вчера разобрали кейс участника с доходом 120 000 рублей за 4 месяца работы.",
  "Не в удаче дело, а в системе и масштабировании каждого шага без розовых очков.",
  "Спокойно двигаемся по чуть-чуть и разбираем практику на примерах.",
].join("\n\n");

const SAMPLE_BUNDLE = [
  ANCHOR_MARKERS.start,
  "Якорный кейс: доход 120 000 рублей за 4 месяца, старт с нуля.",
  ANCHOR_MARKERS.end,
  "",
  "## ДОНОР [FACT-0001]",
  "Дополнительный факт из другого чанка бандла: 15 минут в день.",
].join("\n");

const BEST_EXAMPLES: BestExample[] = [
  { id: "BEST-0003", text: "Эталонный пост 1.", pillar: "HUMAN" },
  { id: "BEST-0022", text: "Эталонный пост 2.", pillar: "PROOF" },
  { id: "BEST-0010", text: "Эталонный пост 3.", pillar: "METHOD" },
];

function makeIssue(overrides: Partial<SynthesizedIssue> = {}): SynthesizedIssue {
  return {
    paragraph: "P2",
    quote: "Не в удаче дело, а в системе",
    checkers: ["ai_tells"],
    severity: "medium",
    agreedByBoth: false,
    sourceIds: ["I1"],
    reason: "Искусственный контраст «не X, а Y».",
    ...overrides,
  };
}

function makeSummary(issues: SynthesizedIssue[]): ValidationSummary {
  return {
    round: 1,
    inputCount: issues.length,
    issues,
    dropped: [],
    degraded: false,
    error: null,
    model: "synth-model",
    cost: 0.01,
    promptVersion: "1",
    attempts: 1,
  };
}

test("selectRegenerationMode и prepareRegenerationInput: выбор surgical/deep и правило передачи бандла", () => {
  // 1. surgical без groundedness -> передаётся ТОЛЬКО anchorPrefix с пометкой про факты доноров
  const surgicalNoGrounded = prepareRegenerationInput({
    pillar: "PROOF",
    topic: "тема",
    oldText: SAMPLE_POST,
    verdict: "warn",
    issues: [makeIssue({ checkers: ["voice_tone"], severity: "low", agreedByBoth: false })],
    bundleContext: SAMPLE_BUNDLE,
    bestExamples: BEST_EXAMPLES,
  });
  assert.equal(surgicalNoGrounded.mode, "surgical");
  assert.equal(surgicalNoGrounded.usedFullBundle, false);
  assert.equal(surgicalNoGrounded.contextKind, "anchor");
  assert.ok(surgicalNoGrounded.contextText?.includes("Якорный кейс"));
  assert.equal(surgicalNoGrounded.contextText?.includes("FACT-0001"), false);

  const anchorMsgs = buildRegenerationMessages(surgicalNoGrounded, "SYS", "GUARD");
  assert.ok(anchorMsgs[1].content.includes("Якорь поста"));
  assert.ok(anchorMsgs[1].content.includes("остальные факты из поста не трогать"));
  assert.equal(anchorMsgs[1].content.includes("FACT-0001"), false);

  // 2. surgical С groundedness -> передаётся ПОЛНЫЙ бандл
  const surgicalWithGrounded = prepareRegenerationInput({
    pillar: "PROOF",
    topic: "тема",
    oldText: SAMPLE_POST,
    verdict: "warn",
    issues: [makeIssue({ checkers: ["groundedness"], severity: "medium", agreedByBoth: false })],
    bundleContext: SAMPLE_BUNDLE,
    bestExamples: BEST_EXAMPLES,
  });
  assert.equal(surgicalWithGrounded.mode, "surgical");
  assert.equal(surgicalWithGrounded.usedFullBundle, true);
  assert.equal(surgicalWithGrounded.contextKind, "full");
  assert.ok(surgicalWithGrounded.contextText?.includes("FACT-0001"));

  // 3. deep БЕЗ groundedness (verdict === "fail", structure medium, compliance medium, 2+ agreedByBoth, >= 3 high/medium) -> ПОЛНЫЙ бандл
  assert.equal(selectRegenerationMode("fail", [makeIssue({ severity: "low" })]), "deep");
  assert.equal(
    selectRegenerationMode("warn", [makeIssue({ checkers: ["structure"], severity: "medium" })]),
    "deep",
  );
  assert.equal(
    selectRegenerationMode("warn", [makeIssue({ checkers: ["compliance"], severity: "medium" })]),
    "deep",
  );
  assert.equal(
    selectRegenerationMode("warn", [makeIssue({ checkers: ["compliance"], severity: "low" })]),
    "surgical",
  );
  assert.equal(
    selectRegenerationMode(
      "warn",
      [
        makeIssue({ paragraph: "P1", checkers: ["voice_tone"], severity: "medium", agreedByBoth: true }),
        makeIssue({ paragraph: "P2", checkers: ["ai_tells"], severity: "medium", agreedByBoth: true }),
      ],
    ),
    "deep",
  );
  assert.equal(
    selectRegenerationMode(
      "warn",
      [
        makeIssue({ paragraph: "P1", checkers: ["voice_tone"], severity: "low", agreedByBoth: true }),
        makeIssue({ paragraph: "P2", checkers: ["ai_tells"], severity: "low", agreedByBoth: true }),
      ],
    ),
    "surgical",
  );
  assert.equal(
    selectRegenerationMode(
      "warn",
      [
        makeIssue({ paragraph: "P1", checkers: ["voice_tone"], severity: "low", agreedByBoth: true }),
        makeIssue({ paragraph: "P2", checkers: ["ai_tells"], severity: "low", agreedByBoth: true }),
        makeIssue({ paragraph: "P3", checkers: ["voice_tone"], severity: "low", agreedByBoth: true }),
      ],
    ),
    "deep",
  );
  assert.equal(
    selectRegenerationMode(
      "warn",
      [
        makeIssue({ paragraph: "P1", checkers: ["voice_tone"], severity: "low", agreedByBoth: true }),
        makeIssue({ paragraph: "P2", checkers: ["voice_tone"], severity: "low", agreedByBoth: false }),
        makeIssue({ paragraph: "P3", checkers: ["ai_tells"], severity: "low", agreedByBoth: false }),
      ],
    ),
    "surgical",
  );
  assert.equal(
    selectRegenerationMode(
      "warn",
      [
        makeIssue({ paragraph: "P1", severity: "medium" }),
        makeIssue({ paragraph: "P2", severity: "medium" }),
      ],
    ),
    "surgical",
  );
  assert.equal(
    selectRegenerationMode(
      "warn",
      Array.from({ length: 3 }, (_, idx) => makeIssue({ paragraph: `P${idx + 1}`, severity: "medium" })),
    ),
    "deep",
  );
  assert.equal(
    selectRegenerationMode(
      "warn",
      Array.from({ length: 4 }, (_, idx) =>
        makeIssue({ paragraph: `P${idx + 1}`, checkers: ["voice_tone"], severity: "low", agreedByBoth: false }),
      ),
    ),
    "surgical",
  );
  assert.equal(
    selectRegenerationMode(
      "warn",
      Array.from({ length: 5 }, (_, idx) =>
        makeIssue({ paragraph: `P${idx + 1}`, checkers: ["voice_tone"], severity: "low", agreedByBoth: false }),
      ),
    ),
    "deep",
  );

  const deepNoGrounded = prepareRegenerationInput({
    pillar: "PROOF",
    topic: "тема",
    oldText: SAMPLE_POST,
    verdict: "fail",
    issues: [makeIssue({ checkers: ["ai_tells"], severity: "high", agreedByBoth: true })],
    bundleContext: SAMPLE_BUNDLE,
    bestExamples: BEST_EXAMPLES,
  });
  assert.equal(deepNoGrounded.mode, "deep");
  assert.equal(deepNoGrounded.usedFullBundle, true);
  assert.equal(deepNoGrounded.contextKind, "full");
  assert.ok(deepNoGrounded.contextText?.includes("FACT-0001"));

  const deepMsgs = buildRegenerationMessages(deepNoGrounded, "SYS", "GUARD");
  assert.ok(deepMsgs[1].content.includes("## Полный бандл"));
  assert.ok(deepMsgs[1].content.includes("FACT-0001"));

  // 4. Пустой bundleContext -> блок фактуры опускается без ошибки
  const noBundle = prepareRegenerationInput({
    pillar: "PROOF",
    topic: null,
    oldText: SAMPLE_POST,
    verdict: "warn",
    issues: [makeIssue()],
    bundleContext: null,
    bestExamples: BEST_EXAMPLES,
  });
  assert.equal(noBundle.contextKind, "none");
  assert.equal(noBundle.contextText, null);
  assert.equal(noBundle.usedFullBundle, false);
  const noBundleMsgs = buildRegenerationMessages(noBundle, "SYS", "GUARD");
  assert.equal(noBundleMsgs[1].content.includes("## Полный бандл"), false);
  assert.equal(noBundleMsgs[1].content.includes("## Якорь поста"), false);
});

test("buildRegenerationMessages: сводка над постом, порядок P1 -> Pn и проброс claims[] / claimId", () => {
  const issues: SynthesizedIssue[] = [
    makeIssue({ paragraph: "P1", quote: "кейс участника", claimId: "C1", checkers: ["groundedness"], severity: "high", agreedByBoth: false }),
    makeIssue({ paragraph: "P2", quote: "масштабировании", claimId: "C999", severity: "medium", agreedByBoth: true }),
    makeIssue({ paragraph: "P3", quote: "Спокойно двигаемся", severity: "low", agreedByBoth: true }),
  ];

  const prepared = prepareRegenerationInput({
    pillar: "METHOD",
    topic: "разбор",
    oldText: SAMPLE_POST,
    verdict: "warn",
    issues,
    claims: [
      {
        id: "C1",
        type: "fact",
        text: "Участник заработал 120 000 рублей на семинаре",
        quote: "кейс участника",
        paragraphIndex: 0,
      },
    ],
    bundleContext: null,
    bestExamples: BEST_EXAMPLES,
  });

  const msgs = buildRegenerationMessages(prepared, "REGEN_PROMPT", "GUARDRAILS_TEXT");
  assert.ok(msgs[0].content.includes("REGEN_PROMPT"));
  assert.ok(msgs[0].content.includes("GUARDRAILS_TEXT"));

  const user = msgs[1].content;
  const idxSummary = user.indexOf("## Сводка обязательных замечаний");
  const idxPost = user.indexOf("## Исходный пост");
  const idxIssues = user.indexOf("## Замечания валидации");
  const idxBest = user.indexOf("## Примеры живости речи");
  assert.ok(idxSummary > 0 && idxSummary < idxPost, "сводка обязательных замечаний должна идти выше исходного поста");
  assert.ok(idxPost < idxIssues && idxIssues < idxBest, "порядок блоков user-сообщения должен соответствовать плану");

  const idxP1 = user.indexOf('"paragraph": "P1"');
  const idxP2 = user.indexOf('"paragraph": "P2"');
  const idxP3 = user.indexOf('"paragraph": "P3"');
  assert.ok(idxP1 > 0 && idxP2 > idxP1 && idxP3 > idxP2, "порядок P1 -> P2 -> P3 должен сохраняться");
  assert.ok(user.includes('"id": "F1"'));
  assert.ok(user.includes('"claimId": "C1"'));
  assert.ok(user.includes('"claimType": "fact"'));
  assert.ok(user.includes('"claimText": "Участник заработал 120 000 рублей на семинаре"'));
  // Несуществующий claimId C999 не должен падать и не добавляет claimType/claimText
  assert.equal(prepared.issues[1].claimType, undefined);
  assert.equal(prepared.issues[1].claimText, undefined);
  assert.ok(user.includes('"agreedByBoth": true'));
  assert.ok(user.includes('"agreedByBoth": false'));
  assert.equal(user.includes("MUST"), false, "не должно быть искусственных ярлыков MUST");
  assert.equal(user.includes("OPTIONAL"), false, "не должно быть искусственных ярлыков OPTIONAL");
});

test("parseRegenerationOutput: контракт <fixes> + <regenerated_post>, нормализация и жёсткий retry только по high", () => {
  const prepared = prepareRegenerationInput({
    pillar: "PROOF",
    topic: "тема",
    oldText: SAMPLE_POST,
    verdict: "warn",
    issues: [
      makeIssue({ paragraph: "P1", severity: "high", checkers: ["groundedness"] }),
      makeIssue({ paragraph: "P2", severity: "medium", checkers: ["ai_tells"] }),
      makeIssue({ paragraph: "P3", severity: "low", checkers: ["voice_tone"] }),
    ],
    bundleContext: SAMPLE_BUNDLE,
    bestExamples: BEST_EXAMPLES,
  });

  // 1. Валидные <fixes> + <regenerated_post> с нормализацией регистра/пробелов и лишним полем
  const validRaw = [
    "<fixes>",
    JSON.stringify([
      { id: " f1 ", action: " REMOVED ", note: "  убрана выдумка  ", extraField: 123 },
      { id: "F2", action: "rewritten", note: "переписано без контраста" },
    ]),
    "</fixes>",
    "<regenerated_post>",
    "Чистый текст поста.",
    "</regenerated_post>",
  ].join("\n");
  const okWithMediumLow = parseRegenerationOutput(validRaw, prepared.issues);
  assert.equal(okWithMediumLow.ok, true);
  if (okWithMediumLow.ok) {
    assert.equal(okWithMediumLow.text, "Чистый текст поста.");
    assert.equal(okWithMediumLow.text.includes("<fixes>"), false);
    assert.equal(okWithMediumLow.fixes.length, 2);
    assert.equal(okWithMediumLow.fixes[0].id, "F1");
    assert.equal(okWithMediumLow.fixes[0].action, "removed");
    assert.equal(okWithMediumLow.fixes[0].note, "убрана выдумка");
    assert.equal(okWithMediumLow.warnings.length, 1, "пропуск low даёт warning без retry");
    assert.match(okWithMediumLow.warnings[0], /F3/);
  }

  // 2. Отсутствие <fixes> -> retry
  assert.equal(parseRegenerationOutput("<regenerated_post>Текст</regenerated_post>", prepared.issues).ok, false);

  // 3. Пропуск обязательного high-пункта F1 -> retry
  const missingHighRaw = `<fixes>[{"id":"F2","action":"rewritten","note":"ок"}]</fixes><regenerated_post>Текст</regenerated_post>`;
  const missingHigh = parseRegenerationOutput(missingHighRaw, prepared.issues);
  assert.equal(missingHigh.ok, false);
  if (!missingHigh.ok) assert.match(missingHigh.error, /F1/);

  // 4. Пропуск medium/low при закрытом high -> ok: true с warning
  const onlyHighRaw = `<fixes>[{"id":"F1","action":"corrected_from_bundle","note":"по бандлу"}]</fixes><regenerated_post>Текст</regenerated_post>`;
  const onlyHigh = parseRegenerationOutput(onlyHighRaw, prepared.issues);
  assert.equal(onlyHigh.ok, true);
  if (onlyHigh.ok) assert.equal(onlyHigh.warnings.length, 2);

  // 5. Утечка <fixes> внутрь <regenerated_post> отклоняется
  const leaked = `<fixes>[]</fixes><regenerated_post>Текст <fixes>внутри</fixes></regenerated_post>`;
  assert.equal(parseRegenerationOutput(leaked, prepared.issues).ok, false);
});

test("parseRegeneratedPost и checkRegenerationGuards: XML и Pre-Flight Guards", () => {
  // XML parser
  assert.equal(parseRegeneratedPost("без тега").ok, false);
  assert.equal(parseRegeneratedPost("<regenerated_post>   </regenerated_post>").ok, false);
  const twoTags = parseRegeneratedPost(
    "<regenerated_post>Первый</regenerated_post>\n<regenerated_post>Второй</regenerated_post>",
  );
  assert.equal(twoTags.ok, false, "два тега <regenerated_post> должны отклоняться");
  const parsed = parseRegeneratedPost("  <regenerated_post>\nГотовый текст.\n</regenerated_post>  ");
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.equal(parsed.text, "Готовый текст.");

  const mediumIssue = [makeIssue({ severity: "medium", agreedByBoth: true })];

  // 1. Отсев [P1]
  const gPrefix = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: `[P1] ${SAMPLE_POST} (правка)`,
    issues: mediumIssue,
    hasGroundednessIssues: false,
    factContext: null,
  });
  assert.equal(gPrefix.ok, false);
  if (!gPrefix.ok) assert.match(gPrefix.reason, /\[P1\]/);

  // 2. Отсев markdown-фенсов
  const gFence = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: "```\n" + SAMPLE_POST + " правка\n```",
    issues: mediumIssue,
    hasGroundednessIssues: false,
    factContext: null,
  });
  assert.equal(gFence.ok, false);

  // 3. Отсев чат-вводки (и допуск живых русских зачинов «Конечно, …» / уже присутствующей вводки)
  const gChat = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: `Вот исправленный текст:\n\n${SAMPLE_POST}`,
    issues: mediumIssue,
    hasGroundednessIssues: false,
    factContext: null,
  });
  assert.equal(gChat.ok, false);

  const gChatCombined = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: `Конечно, вот исправленный пост:\n\n${SAMPLE_POST}`,
    issues: mediumIssue,
    hasGroundednessIssues: false,
    factContext: null,
  });
  assert.equal(gChatCombined.ok, false);

  const gLiveIntro = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: SAMPLE_POST.replace("Друзья, вчера", "Конечно, вчера"),
    issues: mediumIssue,
    hasGroundednessIssues: false,
    factContext: null,
  });
  assert.equal(gLiveIntro.ok, true, "живой зачин на «Конечно, …» не должен отклоняться");

  const gDecimalComma = checkRegenerationGuards({
    oldText: "Доход вырос в 2.5 раза за 4 месяца работы над каналом без розовых очков.",
    regeneratedText: "Доход вырос в 2,5 раза за 4 месяца спокойной работы над каналом.",
    issues: mediumIssue,
    hasGroundednessIssues: false,
    factContext: null,
  });
  assert.equal(gDecimalComma.ok, true, "нормализация 2.5 -> 2,5 должна проходить Number-Lock");

  // 4. Неизменённый текст при серьёзных замечаниях отклоняется, при одиночном low — допустим
  const gUnchangedSerious = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: SAMPLE_POST,
    issues: mediumIssue,
    hasGroundednessIssues: false,
    factContext: null,
  });
  assert.equal(gUnchangedSerious.ok, false);

  const gUnchangedLow = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: SAMPLE_POST,
    issues: [makeIssue({ severity: "low", agreedByBoth: false })],
    hasGroundednessIssues: false,
    factContext: null,
  });
  assert.equal(gUnchangedLow.ok, true);

  // 5. Выход за коридор длины ±35%
  const gLen = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: "Слишком короткий текст.",
    issues: mediumIssue,
    hasGroundednessIssues: false,
    factContext: null,
  });
  assert.equal(gLen.ok, false);
  if (!gLen.ok) assert.match(gLen.reason, /длина/);

  // 6. Number-Lock: выдуманное число отклоняется при hasGroundednessIssues === false
  const editedWithFakeNum = SAMPLE_POST.replace("масштабировании", "росте в 77 раз");
  const gNumLock = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: editedWithFakeNum,
    issues: mediumIssue,
    hasGroundednessIssues: false,
    factContext: null,
  });
  assert.equal(gNumLock.ok, false);
  if (!gNumLock.ok) assert.match(gNumLock.reason, /77/);

  // Number-Lock разрешает числа из переданного factContext (например 15 из бандла)
  const editedWithBundleNum = SAMPLE_POST.replace("масштабировании", "работе по 15 минут");
  const gNumFromContext = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: editedWithBundleNum,
    issues: mediumIssue,
    hasGroundednessIssues: false,
    factContext: SAMPLE_BUNDLE,
  });
  assert.equal(gNumFromContext.ok, true);

  // Точечный Number-Lock при groundedness + полном бандле:
  // новое число вне bundle ∪ cleanOldText -> { ok: false }; число из бандла или чистого абзаца -> { ok: true }.
  const groundedIssue = [
    makeIssue({
      paragraph: "P2",
      quote: "масштабировании каждого шага",
      checkers: ["groundedness"],
      severity: "high",
    }),
  ];
  const editedGroundedFake = SAMPLE_POST.replace(
    "масштабировании каждого шага без розовых очков.",
    "росте в 77 раз за неделю.",
  );
  const gNumGroundedFake = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: editedGroundedFake,
    issues: groundedIssue,
    hasGroundednessIssues: true,
    factContext: SAMPLE_BUNDLE,
    contextKind: "full",
  });
  assert.equal(gNumGroundedFake.ok, false);
  if (!gNumGroundedFake.ok) assert.match(gNumGroundedFake.reason, /77/);

  const editedGroundedValid = SAMPLE_POST.replace(
    "масштабировании каждого шага без розовых очков.",
    "работе по 15 минут с доходом 120 000 рублей.",
  );
  const gNumGroundedOk = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: editedGroundedValid,
    issues: groundedIssue,
    hasGroundednessIssues: true,
    factContext: SAMPLE_BUNDLE,
    contextKind: "full",
  });
  assert.equal(gNumGroundedOk.ok, true);

  // При groundedness без полного бандла (contextKind !== "full") — fallback, не падает
  const gNumGroundedNoBundle = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: editedGroundedFake,
    issues: groundedIssue,
    hasGroundednessIssues: true,
    factContext: null,
    contextKind: "none",
  });
  assert.equal(gNumGroundedNoBundle.ok, true);
});

test("checkRegenerationGuards: мягкий Quote-Survival Guard (жёсткий блок только на длинных high)", () => {
  // 1. Дословное выживание длинной high-цитаты (>= 3 слов или >= 15 символов) -> { ok: false }
  const longHigh = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: SAMPLE_POST.replace("Спокойно двигаемся", "Продолжаем двигаться"),
    issues: [
      makeIssue({
        paragraph: "P2",
        quote: "Не в удаче дело, а в системе",
        checkers: ["groundedness"],
        severity: "high",
      }),
    ],
    hasGroundednessIssues: true,
    factContext: SAMPLE_BUNDLE,
    contextKind: "full",
  });
  assert.equal(longHigh.ok, false);
  if (!longHigh.ok) assert.match(longHigh.reason, /Quote-Survival/);

  // 2. Короткая high-цитата (< 3 слов и < 15 символов) -> { ok: true } с warning
  const shortHigh = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: SAMPLE_POST.replace("Спокойно двигаемся", "Постепенно двигаемся"),
    issues: [
      makeIssue({
        paragraph: "P2",
        quote: "очков",
        checkers: ["ai_tells"],
        severity: "high",
      }),
    ],
    hasGroundednessIssues: false,
    factContext: SAMPLE_BUNDLE,
    contextKind: "full",
  });
  assert.equal(shortHigh.ok, true);
  if (shortHigh.ok) {
    assert.ok(shortHigh.warnings.some((w) => w.kind === "short_high_quote_survived"));
  }

  // 3. Дословное выживание medium groundedness -> { ok: true } с warning
  const mediumGrounded = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: SAMPLE_POST.replace("Спокойно двигаемся", "Постепенно двигаемся"),
    issues: [
      makeIssue({
        paragraph: "P2",
        quote: "масштабировании каждого шага",
        checkers: ["groundedness"],
        severity: "medium",
      }),
    ],
    hasGroundednessIssues: true,
    factContext: SAMPLE_BUNDLE,
    contextKind: "full",
  });
  assert.equal(mediumGrounded.ok, true);
  if (mediumGrounded.ok) {
    assert.ok(mediumGrounded.warnings.some((w) => w.kind === "medium_groundedness_quote_survived"));
  }

  // 4. Уровень Б: косметическая правка с высоким token-overlap (как P5 C11) -> { ok: true } с warning
  const overlapCase = checkRegenerationGuards({
    oldText: "Вечером за час разобрал таблицу клиентов и подготовил короткий план работы.",
    regeneratedText: "Разобрал таблицу клиентов и подготовил короткий план работы.",
    issues: [
      makeIssue({
        paragraph: "P1",
        quote: "Вечером разобрал таблицу клиентов и подготовил короткий план работы",
        checkers: ["groundedness"],
        severity: "high",
      }),
    ],
    hasGroundednessIssues: true,
    factContext: "Таблица клиентов и план работы.",
    contextKind: "full",
  });
  assert.equal(overlapCase.ok, true);
  if (overlapCase.ok) {
    assert.ok(overlapCase.warnings.some((w) => w.kind === "high_token_overlap"));
  }
});

test("computeRegenerationDiff: поабзацный diff, счётчики и дельта anti-маркеров", () => {
  const rules = buildMarkerRules({
    fear: "",
    bio: "",
    emotional: "",
    anti: "## 2. Бизнес-абстракции\n- «масштабирование»\n",
  });
  const after = SAMPLE_POST.replace("масштабировании каждого шага", "последовательной работе");
  const diff = computeRegenerationDiff({
    oldText: SAMPLE_POST,
    regeneratedText: after,
    markerRules: rules,
    usedFiles: [
      { name: "Regeneration_Prompt", version: "1" },
      { name: "GUARDRAILS", version: "2" },
    ],
  });
  assert.equal(diff.totalParagraphs, 3);
  assert.equal(diff.changedParagraphs, 1);
  assert.equal(diff.editRatio, 0.3333);
  assert.equal(diff.wordEditRatio, 0.0811);
  assert.equal(diff.paragraphs[0].status, "unchanged");
  assert.equal(diff.paragraphs[1].status, "modified");
  assert.equal(diff.paragraphs[2].status, "unchanged");
  assert.equal(diff.antiCountBefore, 1);
  assert.equal(diff.antiCountAfter, 0);
  assert.deepEqual(diff.usedFiles, [
    { name: "Regeneration_Prompt", version: "1" },
    { name: "GUARDRAILS", version: "2" },
  ]);
});

test("runRegeneration: 0 замечаний -> skipped без LLM; retry с пробросом ошибки; failed без падения", async () => {
  const persisted: PersistRegenerationInput[] = [];
  const baseDeps = {
    loadRegenerationPrompt: async () => ({ text: "PROMPT", version: "3" }),
    loadGuardrails: async () => ({ text: "GUARDRAILS", version: "4" }),
    loadBestExamples: async () => BEST_EXAMPLES,
    loadMarkerRules: async () => [],
    persistRegenerationRun: async (rec: PersistRegenerationInput) => {
      persisted.push(rec);
      return `reg-${persisted.length}`;
    },
  };

  // 1. 0 замечаний -> skipped без вызова LLM
  let llmCalls = 0;
  const skipped = await runRegeneration(
    {
      pipelineRunId: "run-1",
      pillar: "PROOF",
      topic: "тема",
      oldText: SAMPLE_POST,
      verdict: "pass",
      summary: makeSummary([]),
    },
    {
      ...baseDeps,
      chat: async () => {
        llmCalls += 1;
        return { text: "", model: "m", fallback: false, cost: 0.1 };
      },
    },
  );
  assert.equal(llmCalls, 0);
  assert.equal(skipped.status, "skipped");
  assert.equal(skipped.regeneratedText, null);
  assert.equal(skipped.diff, null);
  assert.equal(skipped.cost, 0);
  assert.equal(persisted[0].status, "skipped");
  assert.equal("cost" in persisted[0], false);

  // 2. Диалоговый retry (assistant + user) после ошибки гварда + сброс lastAssistantText при сетевом throw -> done
  const seenMessageLists: ChatMessage[][] = [];
  let attempt = 0;
  const goodText = SAMPLE_POST.replace(
    "Не в удаче дело, а в системе и масштабировании каждого шага без розовых очков.",
    "Здесь работает спокойная система и понятные шаги без розовых очков.",
  );
  const badAssistantText = `<fixes>[{"id":"F1","paragraph":"P2","severity":"medium","action":"rewritten","note":"проба"}]</fixes>\n<regenerated_post>[P1] ${goodText}</regenerated_post>`;
  const retryChat: ChatFn = async (messages: ChatMessage[]) => {
    attempt += 1;
    seenMessageLists.push(messages);
    if (attempt === 1) {
      return {
        text: badAssistantText,
        model: "gemini-helium",
        fallback: false,
        cost: 0.02,
      };
    }
    if (attempt === 2) {
      throw new Error("temporary network timeout");
    }
    return {
      text: `<fixes>[{"id":"F1","paragraph":"P2","severity":"medium","action":"rewritten","note":"убрал контраст и [P1]"}]</fixes>\n<regenerated_post>${goodText}</regenerated_post>`,
      model: "gemini-helium",
      fallback: false,
      cost: 0.03,
    };
  };

  const done = await runRegeneration(
    {
      pipelineRunId: "run-2",
      pillar: "PROOF",
      topic: "тема",
      oldText: SAMPLE_POST,
      verdict: "warn",
      summary: makeSummary([makeIssue({ agreedByBoth: true })]),
      bundleContext: SAMPLE_BUNDLE,
    },
    { ...baseDeps, chat: retryChat },
  );
  assert.equal(done.status, "done");
  assert.equal(done.attempts, 3);
  assert.equal(done.regeneratedText, goodText);
  assert.equal(done.model, "gemini-helium");
  assert.equal(done.promptVersion, "3");
  assert.deepEqual(done.bestExampleIds, ["BEST-0003", "BEST-0022", "BEST-0010"]);
  assert.ok(Math.abs(done.cost - 0.05) < 1e-9);
  assert.equal(seenMessageLists[0].length, 2, "попытка 1 получает чистые baseMessages");
  assert.equal(seenMessageLists[1].length, 4, "попытка 2 после ошибки гварда получает base + assistant + user");
  assert.equal(seenMessageLists[1][2].role, "assistant");
  assert.equal(seenMessageLists[1][2].content, badAssistantText);
  assert.equal(seenMessageLists[1][3].role, "user");
  assert.ok(seenMessageLists[1][3].content.includes("[P1]..[Pn]"), "ошибка гварда 1-й попытки должна попасть в user 2-й попытки");
  assert.equal(seenMessageLists[2].length, 2, "после сетевого throw попытка 3 должна сбрасывать lastAssistantText и идти с чистыми baseMessages");
  assert.ok(done.fixes && done.fixes.length === 1 && done.fixes[0].action === "rewritten");
  assert.ok(persisted[persisted.length - 1].fixes?.length === 1);
  assert.ok(done.diff);
  assert.equal(done.diff?.changedParagraphs, 1);

  // 3. Исчерпание попыток -> status="failed" без throw, накопленный cost сохранён
  let failCalls = 0;
  const failed = await runRegeneration(
    {
      pipelineRunId: "run-3",
      pillar: "PROOF",
      topic: "тема",
      oldText: SAMPLE_POST,
      verdict: "warn",
      summary: makeSummary([makeIssue()]),
    },
    {
      ...baseDeps,
      chat: async () => {
        failCalls += 1;
        return { text: "ответ без XML-тега", model: "deepseek", fallback: false, cost: 0.01 };
      },
    },
  );
  assert.equal(failCalls, RETRY_DEFAULTS.validateAttempts);
  assert.equal(failed.status, "failed");
  assert.equal(failed.regeneratedText, null);
  assert.equal(failed.diff, null);
  assert.ok(failed.error);
  assert.ok(Math.abs(failed.cost - RETRY_DEFAULTS.validateAttempts * 0.01) < 1e-9);
  assert.equal(persisted[persisted.length - 1].status, "failed");
  assert.equal("cost" in persisted[persisted.length - 1], false);
});

test("runPipeline: интеграция regeneration — финал получает regeneratedText, failed откатывает на G7", async () => {
  const okEval: EvalResult = {
    ok: true,
    metrics: { coherence: 2, coverage: 3, legibility: 2, noise: 1, composite: 2 },
    reasoning: { coherence: "c", coverage: "cov", legibility: "l", noise: "n" },
    judgeModel: "m",
    error: null,
    cost: 0,
  };
  const bundle: BundleResult = {
    context: SAMPLE_BUNDLE,
    chunks: [],
    composition: { anchor: 1, knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
    counters: { recallCore: 0, recallSpices: 0, union: 0, dedup: 0, gate: 0, mmr: 0, rerankOut: 0, context: 0 },
    truncated: false,
    anchor: {
      id: "A",
      profile: {
        id: "A",
        type: "knowledge",
        text: "t",
        topic: "тема",
        pillars: [],
        sScheme: null,
        closingType: null,
        fearClosed: [],
        markers: null,
        emotion: null,
        depletion: 0,
        embedding: null,
        factEmbeddings: null,
      },
    },
    proxy: {
      typeCoverage: 0,
      perType: { knowledge: 0, case: 0, fact: 0, best: 0, swipe: 0, audience: 0 },
      nearDupSurvived: 0,
      paragraphDupSurvived: 0,
    },
  };

  const events: PipelineEvent[] = [];
  const costs: Array<[string, number]> = [];
  const outDone = await runPipeline("PROOF", {
    pickAnchor: async () => "anc",
    createRun: async () => "run-pipe-1",
    updateRun: async () => {},
    saveBundle: async () => {},
    retrieve: async () => bundle,
    eval: async () => okEval,
    runGeneration: async () => ({
      generatedPostId: "post-1",
      body: SAMPLE_POST,
      model: "gen-m",
      fallback: false,
    }),
    runValidation: async () => ({
      validationRunId: "val-1",
      passport: null,
      metrics: null,
      model: "val-m",
      cost: 0.05,
      error: null,
      checks: [],
      verdict: "warn",
      summary: makeSummary([makeIssue()]),
    }),
    runRegeneration: async () => ({
      regenerationRunId: "reg-1",
      status: "done",
      mode: "surgical",
      usedFullBundle: false,
      oldText: SAMPLE_POST,
      regeneratedText: "Улучшенный текст поста",
      diff: null,
      inputIssues: [makeIssue()],
      bestExampleIds: ["BEST-0003"],
      model: "gemini-helium",
      promptVersion: "1",
      cost: 0.04,
      attempts: 1,
      error: null,
    }),
    loadTitleFiles: async () => new Map<string, string>(),
    loadTitleRefs: async () => [],
    generateTitle: async () => ({ title: "Заголовок", model: "title-m", fallback: false, files: [], cost: 0 }),
    savePostTitle: async () => {},
    recordCost: async (_id, step, cost) => {
      costs.push([step, extractEntryCost(cost) ?? 0]);
    },
    onEvent: (evt) => events.push(evt),
  });

  assert.equal(outDone.result.body, "Улучшенный текст поста");
  assert.ok(costs.some(([step, cost]) => step === "regeneration" && cost === 0.04));
  const regEvt = events.find((e) => e.type === "regenerated");
  assert.ok(regEvt && regEvt.type === "regenerated");
  assert.equal(regEvt.status, "done");
  assert.equal(regEvt.hasText, true);
  assert.equal("cost" in regEvt, false, "SSE-событие regenerated не должно нести cost");
  const doneEvt = events.find((e) => e.type === "done");
  assert.ok(doneEvt && doneEvt.type === "done");
  assert.equal(doneEvt.body, "Улучшенный текст поста");

  // При сбое перегенерации (Вариант А строгости) пайплайн падает, PipelineRun получает failed + stepErrors
  const eventsFail: PipelineEvent[] = [];
  let failedStatus: string | null = null;
  let failedStepErrors: unknown = null;
  await assert.rejects(
    runPipeline("PROOF", {
      pickAnchor: async () => "anc",
      createRun: async () => "run-pipe-2",
      updateRun: async (_id, patch) => {
        if (patch.status === "failed") {
          failedStatus = patch.status;
          failedStepErrors = patch.stepErrors;
        }
      },
      saveBundle: async () => {},
      retrieve: async () => bundle,
      eval: async () => okEval,
      runGeneration: async () => ({
        generatedPostId: "post-2",
        body: SAMPLE_POST,
        model: "gen-m",
        fallback: false,
      }),
      runValidation: async () => ({
        validationRunId: "val-2",
        passport: null,
        metrics: null,
        model: "val-m",
        cost: 0.05,
        error: null,
        checks: [],
        verdict: "warn",
        summary: makeSummary([makeIssue()]),
      }),
      runRegeneration: async () => {
        throw new Error("Regeneration_Prompt не засижен");
      },
      loadTitleFiles: async () => new Map<string, string>(),
      loadTitleRefs: async () => [],
      generateTitle: async () => ({ title: "Заголовок", model: "title-m", fallback: false, files: [], cost: 0 }),
      savePostTitle: async () => {},
      recordCost: async () => {},
      onEvent: (evt) => eventsFail.push(evt),
    }),
    /не засижен/,
  );
  assert.equal(failedStatus, "failed");
  assert.ok(Array.isArray(failedStepErrors) && failedStepErrors.some((e: { step?: string; fatal?: boolean }) => e.step === "regeneration" && e.fatal === true));
  assert.equal(eventsFail.some((e) => e.type === "error"), true);
  const failEvt = eventsFail.find((e) => e.type === "regenerated");
  assert.ok(failEvt && failEvt.type === "regenerated");
  assert.equal(failEvt.status, "failed");
  assert.match(failEvt.error ?? "", /не засижен/);
});

test("WinnerProblemsSummury в Regeneration: обратная совместимость, порядок секций и неприкосновенные инварианты", async () => {
  const judgeSummary = {
    specific: [
      {
        where: "P2",
        quote: "масштабировании каждого шага",
        category: "phrasing" as const,
        issue: "Сделать формулировку проще и живее.",
      },
    ],
    general_notes: ["Текст местами суховат, добавить воздуха в стыках."],
  };

  // 1. При null блок судьи не добавляется вообще.
  const withoutJudge = prepareRegenerationInput({
    pillar: "PROOF",
    topic: "тема",
    oldText: SAMPLE_POST,
    verdict: "warn",
    issues: [makeIssue({ severity: "low", agreedByBoth: false })],
    bundleContext: SAMPLE_BUNDLE,
    bestExamples: BEST_EXAMPLES,
    winnerProblemsSummary: null,
  });
  assert.deepEqual(withoutJudge.judgeSpecificNotes, []);
  assert.deepEqual(withoutJudge.judgeGeneralNotes, []);
  const msgsWithout = buildRegenerationMessages(withoutJudge, "SYS", "GUARD");
  assert.equal(msgsWithout[1].content.includes("WinnerProblemsSummury"), false);
  assert.equal(msgsWithout[1].content.includes("J1"), false);

  // 2. При наличии specific и general_notes блок идёт строго после «Замечания валидации» и до «Примеры живости речи».
  const withJudge = prepareRegenerationInput({
    pillar: "PROOF",
    topic: "тема",
    oldText: SAMPLE_POST,
    verdict: "warn",
    issues: [makeIssue({ checkers: ["voice_tone"], severity: "low", agreedByBoth: false })],
    bundleContext: SAMPLE_BUNDLE,
    bestExamples: BEST_EXAMPLES,
    winnerProblemsSummary: judgeSummary,
  });
  assert.equal(withJudge.mode, "surgical", "заметки судьи не должны переводить surgical в deep");
  assert.equal(withJudge.hasGroundednessIssues, false, "заметки судьи не должны включать Number-Lock для groundedness");
  assert.equal(withJudge.issues.length, 1, "J1..Jn не должны попадать в issues валидации");
  assert.equal(withJudge.judgeSpecificNotes.length, 1);
  assert.equal(withJudge.judgeSpecificNotes[0].id, "J1");

  const msgsWith = buildRegenerationMessages(withJudge, "SYS", "GUARD");
  const userWith = msgsWith[1].content;
  const idxVal = userWith.indexOf("## Замечания валидации");
  const idxJudge = userWith.indexOf("## Заметки судьи по победителю");
  const idxBest = userWith.indexOf("## Примеры живости речи");
  assert.ok(idxVal > 0 && idxJudge > idxVal && idxBest > idxJudge, "блок судьи должен идти между валидацией и BEST-эталонами");
  assert.ok(userWith.includes("### Конкретные места (J1..Jn)"));
  assert.ok(userWith.includes('"id": "J1"'));
  assert.ok(userWith.includes("### Общие замечания и напутствия"));
  assert.ok(userWith.includes("Текст местами суховат"));

  // 3. Не влияет на requiresEdit и expectedIssues (J1 не требуется в <fixes>).
  const guardUnchanged = checkRegenerationGuards({
    oldText: SAMPLE_POST,
    regeneratedText: SAMPLE_POST,
    issues: withJudge.issues,
    hasGroundednessIssues: withJudge.hasGroundednessIssues,
    factContext: withJudge.contextText,
    contextKind: withJudge.contextKind,
  });
  assert.equal(guardUnchanged.ok, true, "наличие J1/general_notes не должно триггерить requiresEdit");

  const parsedNoJ1 = parseRegenerationOutput(
    `<fixes>[{"id":"F1","action":"kept_low","note":"ок"}]</fixes><regenerated_post>${SAMPLE_POST}</regenerated_post>`,
    withJudge.issues,
  );
  assert.equal(parsedNoJ1.ok, true, "parseRegenerationOutput не должен требовать J1 в <fixes>");

  // 4. При issues.length === 0 и непустом WinnerProblemsSummury всё равно skipped без LLM и без запроса в БД.
  let llmCalls = 0;
  let loaderCalls = 0;
  const skipped = await runRegeneration(
    {
      pipelineRunId: "run-skip-judge",
      generatedPostId: "post-skip-judge",
      pillar: "PROOF",
      topic: "тема",
      oldText: SAMPLE_POST,
      verdict: "pass",
      summary: makeSummary([]),
      winnerProblemsSummary: judgeSummary,
    },
    {
      loadWinnerProblemsSummary: async () => {
        loaderCalls += 1;
        return judgeSummary;
      },
      persistRegenerationRun: async () => "reg-skip",
      chat: async () => {
        llmCalls += 1;
        return { text: "", model: "m", fallback: false, cost: 0.1 };
      },
    },
  );
  assert.equal(skipped.status, "skipped");
  assert.equal(llmCalls, 0);
  assert.equal(loaderCalls, 0);
});
