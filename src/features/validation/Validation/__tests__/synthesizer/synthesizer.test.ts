import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { RETRY_DEFAULTS } from "@/shared/lib/net/with-retry";
import type { ChatFn, ChatMessage } from "@/features/generation/BodyGeneration/lib/chat-types";
import type { CheckerEntry } from "../../steps/checkers/types";
import { prepareSynthesizerInput, buildSynthesizerUserMessage } from "../../steps/synthesizer/input";
import { validateSynthesizerAnswer } from "../../steps/synthesizer/validate";
import { synthesizeValidation } from "../../steps/synthesizer";
import { runValidation } from "../../index";
import type { ValidationStepEvent } from "@/features/pipeline/events";

const SAMPLE_TEXT = [
  "Первый абзац про доход 500 000 рублей и опыт команды.",
  "Второй абзац: мы решили проблему быстро, но здесь звучит шаблонная фраза.",
  "Третий абзац про выводы без лишней воды.",
].join("\n\n");

function makeCheck(checkerId: string, issues: CheckerEntry["issues"]): CheckerEntry {
  return {
    checkerId,
    round: 1,
    score: issues.length ? 0.7 : 1,
    issues,
    metrics: {},
    model: "test-model",
    cost: 0.01,
    promptVersion: "1",
    basePromptVersion: "1",
    attempts: 1,
    droppedQuotes: 0,
    error: null,
  };
}

const loadPrompt = async () => ({ text: "SYNTH_PROMPT", version: "1" });

test("synthesizeValidation: fast-path N === 0 без вызова LLM", async () => {
  let called = 0;
  const chat: ChatFn = async () => {
    called += 1;
    return { text: "{}", model: "m", fallback: false, cost: 0.1 };
  };

  const summary = await synthesizeValidation(
    { text: SAMPLE_TEXT, checks: [makeCheck("groundedness", []), makeCheck("ai_tells", [])] },
    { chat, loadSynthesizerPrompt: loadPrompt },
  );

  assert.equal(called, 0);
  assert.equal(summary.inputCount, 0);
  assert.deepEqual(summary.issues, []);
  assert.deepEqual(summary.dropped, []);
  assert.equal(summary.cost, 0);
  assert.equal(summary.attempts, 0);
  assert.equal(summary.degraded, false);
  assert.equal(summary.model, null);
});

test("synthesizeValidation: fast-path N === 1 без вызова LLM", async () => {
  let called = 0;
  const chat: ChatFn = async () => {
    called += 1;
    return { text: "{}", model: "m", fallback: false, cost: 0.1 };
  };

  const summary = await synthesizeValidation(
    {
      text: SAMPLE_TEXT,
      checks: [
        makeCheck("voice_tone", [
          { quote: "шаблонная фраза", severity: "low", reason: "Звучит слишком сухо для разговорного поста." },
        ]),
      ],
    },
    { chat, loadSynthesizerPrompt: loadPrompt },
  );

  assert.equal(called, 0);
  assert.equal(summary.inputCount, 1);
  assert.equal(summary.issues.length, 1);
  assert.equal(summary.issues[0].paragraph, "P2");
  assert.equal(summary.issues[0].quote, "шаблонная фраза");
  assert.deepEqual(summary.issues[0].checkers, ["voice_tone"]);
  assert.deepEqual(summary.issues[0].sourceIds, ["I1"]);
  assert.equal(summary.cost, 0);
  assert.equal(summary.degraded, false);
});

test("prepareSynthesizerInput: сортировка по (paragraphIndex, charStart, claimId, checkerId) и нумерация I1..In", () => {
  const checks: CheckerEntry[] = [
    makeCheck("voice_tone", [
      { quote: "без лишней воды", severity: "low", reason: "Стиль" },
      { quote: "опыт команды", severity: "low", reason: "Тон" },
    ]),
    makeCheck("groundedness", [
      { quote: "доход 500 000 рублей", severity: "high", claimId: "C1", reason: "Факт" },
    ]),
    makeCheck("ai_tells", [
      { quote: "шаблонная фраза", severity: "medium", reason: "Штамп" },
    ]),
  ];

  const items = prepareSynthesizerInput(SAMPLE_TEXT, checks);
  assert.deepEqual(
    items.map((x) => `${x.id}:${x.paragraph}:${x.checkerId}:${x.quote}`),
    [
      "I1:P1:groundedness:доход 500 000 рублей",
      "I2:P1:voice_tone:опыт команды",
      "I3:P2:ai_tells:шаблонная фраза",
      "I4:P3:voice_tone:без лишней воды",
    ],
  );

  const userMsg = buildSynthesizerUserMessage(SAMPLE_TEXT, items, null);
  assert.ok(userMsg.includes("[P1] Первый абзац"));
  assert.ok(userMsg.includes("[P2] Второй абзац"));
  assert.ok(userMsg.includes("[P3] Третий абзац"));
  assert.ok(userMsg.includes('"id": "I1"'));
});

test("synthesizeValidation: слияние дублей и отсев очевидной галлюцинации не-groundedness", async () => {
  const checks: CheckerEntry[] = [
    makeCheck("ai_tells", [
      { quote: "шаблонная фраза", severity: "medium", reason: "Повторная калька в финале предложения." },
      { quote: "шаблонная фраза", severity: "medium", reason: "Канцелярский оборот мешает живому тону." },
    ]),
    makeCheck("voice_tone", [
      { quote: "опыт команды", severity: "low", reason: "Чекер утверждает наличие обращения на «ты», которого нет." },
    ]),
  ];

  let capturedSystem = "";
  const chat: ChatFn = async (messages: ChatMessage[]) => {
    capturedSystem = messages[0].content;
    return {
      text: JSON.stringify({
        issues: [
          {
            paragraph: "P2",
            quote: "шаблонная фраза",
            checkers: ["ai_tells"],
            severity: "medium",
            sourceIds: ["I2", "I3"],
            reason: "Фрагмент выглядит как канцелярская калька и нарушает живой тон изложения.",
          },
        ],
        dropped: [
          {
            sourceId: "I1",
            reason: "100% буквальная галлюцинация: в тексте поста нет обращения на «ты».",
          },
        ],
      }),
      model: "deepseek-synth",
      fallback: false,
      cost: 0.005,
    };
  };

  const summary = await synthesizeValidation(
    { text: SAMPLE_TEXT, checks },
    { chat, loadSynthesizerPrompt: loadPrompt },
  );

  assert.equal(capturedSystem, "SYNTH_PROMPT");
  assert.equal(summary.degraded, false);
  assert.equal(summary.attempts, 1);
  assert.equal(summary.cost, 0.005);
  assert.equal(summary.issues.length, 1);
  assert.deepEqual(summary.issues[0].sourceIds, ["I2", "I3"]);
  assert.equal(summary.dropped.length, 1);
  assert.equal(summary.dropped[0].sourceId, "I1");
  assert.equal(summary.dropped[0].checkerId, "voice_tone");
  assert.equal(summary.dropped[0].quote, "опыт команды");
});

test("synthesizeValidation: Loss-Check (потерянный ID) вызывает retry с текстом ошибки", async () => {
  const checks: CheckerEntry[] = [
    makeCheck("ai_tells", [
      { quote: "шаблонная фраза", severity: "medium", reason: "Штамп" },
    ]),
    makeCheck("structure", [
      { quote: "без лишней воды", severity: "medium", reason: "Слабая концовка" },
    ]),
  ];

  let attempt = 0;
  const userMessages: string[] = [];
  const chat: ChatFn = async (messages: ChatMessage[]) => {
    attempt += 1;
    userMessages.push(messages[1].content);
    if (attempt === 1) {
      // Потерян I2
      return {
        text: JSON.stringify({
          issues: [
            {
              paragraph: "P2",
              quote: "шаблонная фраза",
              checkers: ["ai_tells"],
              severity: "medium",
              sourceIds: ["I1"],
              reason: "Искусственная формулировка снижает доверие к тексту.",
            },
          ],
          dropped: [],
        }),
        model: "m",
        fallback: false,
        cost: 0.002,
      };
    }
    return {
      text: JSON.stringify({
        issues: [
          {
            paragraph: "P2",
            quote: "шаблонная фраза",
            checkers: ["ai_tells"],
            severity: "medium",
            sourceIds: ["I1"],
            reason: "Искусственная формулировка снижает доверие к тексту.",
          },
          {
            paragraph: "P3",
            quote: "без лишней воды",
            checkers: ["structure"],
            severity: "medium",
            sourceIds: ["I2"],
            reason: "Финальная фраза не подводит содержательный итог.",
          },
        ],
        dropped: [],
      }),
      model: "m",
      fallback: false,
      cost: 0.002,
    };
  };

  const summary = await synthesizeValidation(
    { text: SAMPLE_TEXT, checks },
    { chat, loadSynthesizerPrompt: loadPrompt },
  );

  assert.equal(summary.attempts, 2);
  assert.equal(summary.degraded, false);
  assert.equal(summary.cost, 0.004);
  assert.ok(userMessages[1].includes("Потеряны замечания: [I2]"));
});

test("validateSynthesizerAnswer: запрет дропа groundedness, битая цитата и заниженный severity", () => {
  const checks: CheckerEntry[] = [
    makeCheck("groundedness", [
      { quote: "доход 500 000 рублей", severity: "high", claimId: "C1", reason: "Нет в бандле" },
    ]),
    makeCheck("ai_tells", [
      { quote: "шаблонная фраза", severity: "medium", reason: "Штамп" },
    ]),
  ];
  const items = prepareSynthesizerInput(SAMPLE_TEXT, checks);

  // 1. Запрет дропа groundedness
  const resGroundedDrop = validateSynthesizerAnswer(
    {
      issues: [
        {
          paragraph: "P2",
          quote: "шаблонная фраза",
          checkers: ["ai_tells"],
          severity: "medium",
          sourceIds: ["I2"],
          reason: "Штампованный оборот.",
        },
      ],
      dropped: [{ sourceId: "I1", reason: "Галлюцинация" }],
    },
    SAMPLE_TEXT,
    3,
    items,
  );
  assert.equal(resGroundedDrop.ok, false);
  if (!resGroundedDrop.ok) assert.ok(resGroundedDrop.error.includes("groundedness"));

  // 2. Битая цитата (с префиксом [P2])
  const resBadQuote = validateSynthesizerAnswer(
    {
      issues: [
        {
          paragraph: "P1",
          quote: "доход 500 000 рублей",
          claimId: "C1",
          checkers: ["groundedness"],
          severity: "high",
          sourceIds: ["I1"],
          reason: "Факт не подтверждён источником.",
        },
        {
          paragraph: "P2",
          quote: "[P2] шаблонная фраза",
          checkers: ["ai_tells"],
          severity: "medium",
          sourceIds: ["I2"],
          reason: "Штампованный оборот.",
        },
      ],
      dropped: [],
    },
    SAMPLE_TEXT,
    3,
    items,
  );
  assert.equal(resBadQuote.ok, false);

  // 3. Заниженный severity для groundedness и compliance по-прежнему запрещён
  const resLowSev = validateSynthesizerAnswer(
    {
      issues: [
        {
          paragraph: "P1",
          quote: "доход 500 000 рублей",
          claimId: "C1",
          checkers: ["groundedness"],
          severity: "medium",
          sourceIds: ["I1"],
          reason: "Факт не подтверждён источником.",
        },
        {
          paragraph: "P2",
          quote: "шаблонная фраза",
          checkers: ["ai_tells"],
          severity: "medium",
          sourceIds: ["I2"],
          reason: "Искусственный речевой штамп.",
        },
      ],
      dropped: [],
    },
    SAMPLE_TEXT,
    3,
    items,
  );
  assert.equal(resLowSev.ok, false);
  if (!resLowSev.ok) assert.ok(resLowSev.error.includes("занижен"));

  // 4. Заниженный severity для чисто стилевых чекеров (ai_tells/voice_tone/structure) РАЗРЕШЁН
  const resStyleDowngrade = validateSynthesizerAnswer(
    {
      issues: [
        {
          paragraph: "P1",
          quote: "доход 500 000 рублей",
          claimId: "C1",
          checkers: ["groundedness"],
          severity: "high",
          sourceIds: ["I1"],
          reason: "Факт не подтверждён источником.",
        },
        {
          paragraph: "P2",
          quote: "шаблонная фраза",
          checkers: ["ai_tells"],
          severity: "low",
          sourceIds: ["I2"],
          reason: "Локальная шероховатость формулировки.",
        },
      ],
      dropped: [],
    },
    SAMPLE_TEXT,
    3,
    items,
  );
  assert.equal(resStyleDowngrade.ok, true, "понижение severity для стилевого ai_tells разрешено");

  // 5. Занижение severity для compliance по-прежнему запрещено
  const complianceItems = prepareSynthesizerInput(SAMPLE_TEXT, [
    makeCheck("compliance", [
      { quote: "доход 500 000 рублей", severity: "high", reason: "Обещание дохода" },
    ]),
  ]);
  const resComplianceDowngrade = validateSynthesizerAnswer(
    {
      issues: [
        {
          paragraph: "P1",
          quote: "доход 500 000 рублей",
          checkers: ["compliance"],
          severity: "medium",
          sourceIds: ["I1"],
          reason: "Обещание дохода.",
        },
      ],
      dropped: [],
    },
    SAMPLE_TEXT,
    3,
    complianceItems,
  );
  assert.equal(resComplianceDowngrade.ok, false, "понижение severity для compliance запрещено");
});

test("prepareSynthesizerInput: повторяющаяся цитата привязывается к указанному issue.paragraph, а не к первому вхождению", () => {
  const repeatedText = [
    "Первый абзац: доход 500 000 рублей.",
    "Второй абзац без повторов.",
    "Третий абзац: доход 500 000 рублей снова.",
  ].join("\n\n");

  const checks: CheckerEntry[] = [
    makeCheck("structure", [
      { quote: "доход 500 000 рублей", paragraph: "P3", severity: "low", reason: "Повтор факта в P3" },
    ]),
  ];

  const items = prepareSynthesizerInput(repeatedText, checks);
  assert.equal(items.length, 1);
  assert.equal(items[0].paragraph, "P3");
  assert.equal(items[0].paragraphIndex, 3);
});

test("synthesizeValidation: кодовый fallback при отказе LLM (degraded: true)", async () => {
  const checks: CheckerEntry[] = [
    makeCheck("ai_tells", [
      { quote: "шаблонная фраза", severity: "medium", reason: "Искусственная конструкция." },
    ]),
    makeCheck("voice_tone", [
      { quote: "шаблонная фраза", severity: "low", reason: "Не соответствует разговорному тону." },
      { quote: "без лишней воды", severity: "low", reason: "Сухая концовка." },
    ]),
  ];

  let calls = 0;
  const chat: ChatFn = async () => {
    calls += 1;
    return { text: "не-json мусор", model: "bad-model", fallback: false, cost: 0.001 };
  };

  const summary = await synthesizeValidation(
    { text: SAMPLE_TEXT, checks },
    { chat, loadSynthesizerPrompt: loadPrompt },
  );

  assert.equal(calls, RETRY_DEFAULTS.validateAttempts);
  assert.equal(summary.degraded, true);
  assert.ok(summary.error);
  assert.equal(summary.inputCount, 3);
  assert.deepEqual(summary.dropped, []);
  assert.equal(summary.issues.length, 2);
  assert.deepEqual(summary.issues[0].checkers, ["ai_tells", "voice_tone"]);
  assert.equal(summary.issues[0].severity, "medium");
  assert.ok(Math.abs(summary.cost - RETRY_DEFAULTS.validateAttempts * 0.001) < 1e-9);
});

test("runValidation: запускает синтезатор после чекеров, пишет summary в persist и эмитит validation_step", async () => {
  const validPassport = {
    summary: "Короткий пост.",
    paragraphs: [
      { index: 1, chars: 51, function: "тезис", linkToNeighbor: "далее" },
      { index: 2, chars: 67, function: "развитие", linkToNeighbor: "далее" },
      { index: 3, chars: 38, function: "вывод", linkToNeighbor: "конец" },
    ],
    claims: [
      { id: "C1", type: "fact", quote: "доход 500 000 рублей", text: "доход 500 000 рублей", paragraphIndex: 0 },
      { id: "C2", type: "evaluation", quote: "шаблонная фраза", text: "шаблонная фраза", paragraphIndex: 1 },
      { id: "C3", type: "conclusion", quote: "без лишней воды", text: "без лишней воды", paragraphIndex: 2 },
    ],
    numbers: [{ value: "500 000", kind: "number", quote: "доход 500 000 рублей", paragraphIndex: 0 }],
    timeline: [],
    repetitions: [],
    longSentences: [],
    voiceObservations: [],
    suspicious: [],
  };

  let persistedSummary: unknown = null;
  let totalCostRecorded = 0;
  const synthEvents: string[] = [];

  const chat: ChatFn = async (messages: ChatMessage[]) => {
    const sys = messages[0].content;
    if (sys === "ANALYST") {
      return { text: JSON.stringify(validPassport), model: "m-a", fallback: false, cost: 0.01 };
    }
    if (sys === "SYNTH") {
      return {
        text: JSON.stringify({
          issues: [
            {
              paragraph: "P2",
              quote: "шаблонная фраза",
              checkers: ["ai_tells", "voice_tone"],
              severity: "medium",
              sourceIds: ["I1", "I2"],
              reason: "Фраза звучит искусственно и выбивается из разговорного тона.",
            },
          ],
          dropped: [],
        }),
        model: "m-s",
        fallback: false,
        cost: 0.005,
      };
    }
    if (sys.includes("AI_TELLS")) {
      return {
        text: JSON.stringify({
          issues: [{ quote: "шаблонная фраза", severity: "medium", reason: "ИИ-штамп" }],
        }),
        model: "m-c",
        fallback: false,
        cost: 0.01,
      };
    }
    if (sys.includes("VOICE_TONE")) {
      return {
        text: JSON.stringify({
          issues: [{ quote: "шаблонная фраза", severity: "low", reason: "Сухой тон" }],
        }),
        model: "m-c",
        fallback: false,
        cost: 0.01,
      };
    }
    return { text: JSON.stringify({ issues: [] }), model: "m-c", fallback: false, cost: 0.01 };
  };

  const out = await runValidation(
    {
      text: SAMPLE_TEXT,
      pillar: "PROOF",
      topic: "тема",
      format: "пост",
      generatedPostId: "post-1",
      pipelineRunId: "run-1",
      bundleContext: "доход 500 000 рублей",
    },
    {
      chat,
      loadAnalystPrompt: async () => ({ text: "ANALYST", version: "1" }),
      loadSubAgentsBasePrompt: async () => ({ text: "BASE", version: "1" }),
      loadGroundednessPrompt: async () => ({ text: "GROUNDEDNESS", version: "1" }),
      loadCompliancePrompt: async () => ({ text: "COMPLIANCE", version: "1" }),
      loadVoiceTonePrompt: async () => ({ text: "VOICE_TONE", version: "1" }),
      loadAiTellsPrompt: async () => ({ text: "AI_TELLS", version: "1" }),
      loadStructurePrompt: async () => ({ text: "STRUCTURE", version: "1" }),
      loadGuardrails: async () => ({ text: "GUARDRAILS", version: "1" }),
      loadSynthesizerPrompt: async () => ({ text: "SYNTH", version: "1" }),
      loadMarkerRules: async () => [],
      persistValidationRun: async (report) => {
        persistedSummary = report.summary;
        return "val-1";
      },
      recordCost: async (_step, cost) => {
        totalCostRecorded = cost;
      },
      onEvent: (evt) => {
        if (evt.type === "validation_step" && (evt as ValidationStepEvent).step === "synthesizer") {
          synthEvents.push((evt as ValidationStepEvent).status);
        }
      },
    },
  );

  assert.equal(out.error, null);
  assert.ok(out.summary);
  assert.equal(out.summary?.degraded, false);
  assert.equal(out.summary?.issues.length, 1);
  assert.deepEqual(out.summary?.issues[0].sourceIds, ["I1", "I2"]);
  assert.deepEqual(persistedSummary, out.summary);
  assert.deepEqual(synthEvents, ["started", "done"]);
  // analyst (0.01) + 5 checkers * 2 слота x2 (0.10) + synthesizer (0.005) = 0.115
  assert.ok(Math.abs(totalCostRecorded - 0.115) < 1e-9);
});

test("validateSynthesizerAnswer: сохраняет фактический resolved.paragraph при ошибке модели", () => {
  const checks: CheckerEntry[] = [
    makeCheck("ai_tells", [
      { quote: "без лишней воды", paragraph: "P3", severity: "low", reason: "Сухая концовка" },
    ]),
  ];
  const items = prepareSynthesizerInput(SAMPLE_TEXT, checks);

  const res = validateSynthesizerAnswer(
    {
      issues: [
        {
          // Модель ошиблась с абзацем (указала P1 вместо P3)
          paragraph: "P1",
          quote: "без лишней воды",
          checkers: ["ai_tells"],
          severity: "low",
          sourceIds: ["I1"],
          reason: "Фраза звучит слишком сухо для финала.",
        },
      ],
      dropped: [],
    },
    SAMPLE_TEXT,
    3,
    items,
  );

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.issues[0].paragraph, "P3", "должен сохраняться фактический абзац из resolveQuoteWithSpan");
  }
});

test("prepareSynthesizerInput: при промахе поиска цитаты сохраняет валидный issue.paragraph вместо принудительного P1", () => {
  const checks: CheckerEntry[] = [
    makeCheck("voice_tone", [
      { quote: "фраза отсутствующая в тексте", paragraph: "P3", severity: "low", reason: "Не найдено" },
      { quote: "ещё одна пропавшая фраза", paragraph: "P9", severity: "low", reason: "Невалидный индекс" },
    ]),
  ];

  const items = prepareSynthesizerInput(SAMPLE_TEXT, checks);
  const p3Item = items.find((i) => i.quote === "фраза отсутствующая в тексте");
  const badHintItem = items.find((i) => i.quote === "ещё одна пропавшая фраза");
  assert.equal(p3Item?.paragraph, "P3");
  assert.equal(p3Item?.paragraphIndex, 3);
  assert.equal(badHintItem?.paragraph, "P1", "при невалидном hint остаётся фолбэк на P1");
  assert.equal(badHintItem?.paragraphIndex, 1);
});

test("synthesizer: проброс agreedByBoth (validate, fallback, fast-path N === 1)", async () => {
  // 1. Fast-path N === 1: agreedByBoth=true и agreedByBoth=false
  const fastTrue = await synthesizeValidation(
    {
      text: SAMPLE_TEXT,
      checks: [
        makeCheck("voice_tone", [
          { quote: "шаблонная фраза", severity: "low", agreedByBoth: true, reason: "Обе модели" },
        ]),
      ],
    },
    { loadSynthesizerPrompt: loadPrompt },
  );
  assert.equal(fastTrue.issues[0].agreedByBoth, true);

  const fastFalse = await synthesizeValidation(
    {
      text: SAMPLE_TEXT,
      checks: [
        makeCheck("voice_tone", [
          { quote: "шаблонная фраза", severity: "low", agreedByBoth: false, reason: "Одна модель" },
        ]),
      ],
    },
    { loadSynthesizerPrompt: loadPrompt },
  );
  assert.equal(fastFalse.issues[0].agreedByBoth, false);

  // 2. validateSynthesizerAnswer:
  //    - один источник с agreedByBoth=true -> true
  //    - слияние >= 2 чекеров даже при agreedByBoth=false -> true
  //    - одиночный источник с agreedByBoth=false -> false
  const checks: CheckerEntry[] = [
    makeCheck("groundedness", [
      { quote: "доход 500 000 рублей", severity: "high", claimId: "C1", agreedByBoth: true, reason: "Нет в бандле" },
    ]),
    makeCheck("ai_tells", [
      { quote: "шаблонная фраза", severity: "medium", agreedByBoth: false, reason: "ИИ-штамп" },
    ]),
    makeCheck("voice_tone", [
      { quote: "шаблонная фраза", severity: "low", agreedByBoth: false, reason: "Сухой тон" },
      { quote: "без лишней воды", severity: "low", agreedByBoth: false, reason: "Резковато" },
    ]),
  ];
  const items = prepareSynthesizerInput(SAMPLE_TEXT, checks);
  const res = validateSynthesizerAnswer(
    {
      issues: [
        {
          paragraph: "P1",
          quote: "доход 500 000 рублей",
          claimId: "C1",
          checkers: ["groundedness"],
          severity: "high",
          sourceIds: ["I1"],
          reason: "Факт не подтверждён источником.",
        },
        {
          paragraph: "P2",
          quote: "шаблонная фраза",
          checkers: ["ai_tells", "voice_tone"],
          severity: "medium",
          sourceIds: ["I2", "I3"],
          reason: "Штампованная сухая формулировка.",
        },
        {
          paragraph: "P3",
          quote: "без лишней воды",
          checkers: ["voice_tone"],
          severity: "low",
          sourceIds: ["I4"],
          reason: "Резкий тон в финале.",
        },
      ],
      dropped: [],
    },
    SAMPLE_TEXT,
    3,
    items,
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.issues[0].agreedByBoth, true, "agreedByBoth=true от источника");
    assert.equal(res.value.issues[1].agreedByBoth, true, ">= 2 чекеров -> agreedByBoth=true");
    assert.equal(res.value.issues[2].agreedByBoth, false, "одиночная находка -> agreedByBoth=false");
  }

  // 3. Fallback: те же правила для buildFallbackSummary
  const fallback = await synthesizeValidation(
    { text: SAMPLE_TEXT, checks },
    {
      chat: async () => ({ text: "not-json", model: "m", fallback: false, cost: 0 }),
      loadSynthesizerPrompt: loadPrompt,
    },
  );
  assert.equal(fallback.degraded, true);
  assert.equal(fallback.issues.length, 3);
  assert.equal(fallback.issues[0].agreedByBoth, true, "fallback: источник agreedByBoth=true");
  assert.equal(fallback.issues[1].agreedByBoth, true, "fallback: >= 2 чекеров");
  assert.equal(fallback.issues[2].agreedByBoth, false, "fallback: одиночный несогласованный");
});
