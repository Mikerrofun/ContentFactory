// Юнит-тесты детектора точного периодического зацикливания в reasoning
// и пропуска зациклившихся провайдеров в chatWithFallback.
import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import {
  chatText,
  chatWithFallback,
  detectExactSuffixLoop,
  ReasoningLoopDetector,
  ReasoningLoopError,
} from "@/shared/lib/llm";
import { isRetryableError } from "@/shared/lib/net/with-retry";

const encoder = new TextEncoder();

function sseStream(chunks: string[], keepOpen = false): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      if (!keepOpen) controller.close();
    },
  });
}

function makeSseResponse(stream: ReadableStream<Uint8Array>): Response {
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

function reasoningEvents(text: string, sliceSize = 180): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += sliceSize) {
    const part = text.slice(i, i + sliceSize);
    out.push(`data: ${JSON.stringify({ choices: [{ delta: { reasoning: part } }] })}\n\n`);
  }
  return out;
}

test("detectExactSuffixLoop: короткий блок (30..119 симв.) требует 5 повторов подряд", () => {
  const prefix = "Начинаем анализ текста поста и проверяем утверждения по бандлу. ";
  const block = "Подожди, нужно перепроверить абзац P6 ещё раз внимательнее. "; // 60 chars

  assert.equal(detectExactSuffixLoop(prefix + block.repeat(4)), null, "4 повтора короткого блока не должны срабатывать");

  const hit = detectExactSuffixLoop(prefix + block.repeat(5));
  assert.ok(hit, "5 повторов короткого блока подряд должны детектироваться");
  assert.equal(hit.period, block.length);
  assert.ok(hit.repeats >= 5);
});

test("detectExactSuffixLoop: длинный блок (120..1200 симв.) требует 4 повтора подряд и ловит сдвиг чанка", () => {
  const prefix = "Проверяем структуру текста и логические переходы между блоками. ";
  const block =
    "Давайте ещё раз сравним утверждение C12 из абзаца P8 с исходным бандлом: в бандле нет прямой цифры по выручке за квартал, значит нужно проверить контекст соседних абзацев. "; // > 160 chars

  assert.equal(detectExactSuffixLoop(prefix + block.repeat(3)), null, "3 повтора длинного блока не должны срабатывать");

  // Добавляем обрезанный 5-й повтор (проверка инвариантности к границе чанка)
  const hit = detectExactSuffixLoop(prefix + block.repeat(4) + block.slice(0, 27));
  assert.ok(hit, "4 полных повтора + сдвиг границы чанка должны детектироваться");
  assert.equal(hit.period, block.length);
  assert.ok(hit.repeats >= 4);
});

test("ReasoningLoopDetector: не срабатывает на нормальном чек-листе P1..P30 и C1..C40 с повторяющимся выводом", () => {
  const detector = new ReasoningLoopDetector();
  const lines: string[] = [];
  for (let i = 1; i <= 30; i += 1) {
    lines.push(
      `Абзац P${i}: проверяем цитату и формулировки. В этом абзаце нет обещаний гарантированного дохода, давления, стыда или инфоцыганских штампов.\n`,
    );
  }
  for (let i = 1; i <= 40; i += 1) {
    lines.push(`Утверждение C${i} — подтверждено материалами бандла, расхождений не обнаружено.\n`);
  }

  for (const line of lines) {
    assert.equal(detector.push(line), null, `ложное срабатывание на нормальной строке: ${line}`);
  }
});

test("ReasoningLoopDetector: уважает warmup (1500 симв.) и отключается после disable()", () => {
  const detector = new ReasoningLoopDetector();
  const block = "Повторяющаяся короткая строка длиной ровно пятьдесят символов! "; // 63 chars
  // 5 повторов = 315 симв. (< 1500 warmup)
  assert.equal(detector.push(block.repeat(5)), null, "до прогрева 1500 символов детектор не должен срабатывать");

  detector.disable();
  assert.equal(detector.push(block.repeat(40)), null, "после disable() детектор не должен срабатывать");
});

test("chatText (SSE): прерывает стрим при зацикливании reasoning и бросает не-retryable ReasoningLoopError", async (t) => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  t.after(() => {
    process.env.OPENROUTER_API_KEY = prevKey;
  });

  const warmup = Array.from({ length: 20 }, (_, i) => `Шаг ${i + 1}: проверяем абзац P${i + 1}, нарушений не найдено. `).join("");
  const loopBlock =
    "Подожди, надо заново перепроверить фразу из абзаца P6 по бандлу — кажется, здесь есть расхождение, но давайте посмотрим ещё раз на контекст. ";
  const payload = warmup + loopBlock.repeat(6);

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => makeSseResponse(sseStream(reasoningEvents(payload), true))) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  let caught: unknown = null;
  try {
    await chatText([{ role: "user", content: "check" }], {
      model: "test/looping",
      ttftTimeoutMs: 5_000,
      idleTimeoutMs: 5_000,
    });
  } catch (e) {
    caught = e;
  }

  assert.ok(caught instanceof ReasoningLoopError, "должна быть выброшена ReasoningLoopError");
  assert.equal(caught.period, loopBlock.length);
  assert.ok(caught.repeats >= 4);
  assert.equal(isRetryableError(caught), false, "ReasoningLoopError не должна ретраиться на том же провайдере");
});

test("chatText (SSE): пробельные delta.content не отключают reasoning-детектор", async (t) => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  t.after(() => {
    process.env.OPENROUTER_API_KEY = prevKey;
  });

  const warmup = Array.from({ length: 20 }, (_, i) => `Шаг ${i + 1}: проверяем абзац P${i + 1}, нарушений не найдено. `).join("");
  const loopBlock =
    "Подожди, надо заново перепроверить фразу из абзаца P6 по бандлу — кажется, здесь есть расхождение, но давайте посмотрим ещё раз на контекст. ";
  const chunks = [
    `data: ${JSON.stringify({ choices: [{ delta: { content: "  " } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { content: "\n\t\n" } }] })}\n\n`,
    ...reasoningEvents(warmup + loopBlock.repeat(6)),
  ];

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => makeSseResponse(sseStream(chunks, true))) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  let caught: unknown = null;
  try {
    await chatText([{ role: "user", content: "check" }], {
      model: "test/whitespace-reasoning-loop",
      ttftTimeoutMs: 5_000,
      idleTimeoutMs: 5_000,
    });
  } catch (e) {
    caught = e;
  }

  assert.ok(caught instanceof ReasoningLoopError, "должна быть выброшена ReasoningLoopError");
  assert.equal(caught.phase, "reasoning");
});

test("chatText (SSE): консервативный content-детектор не срабатывает на нормальном JSON-массиве похожих объектов", async (t) => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  t.after(() => {
    process.env.OPENROUTER_API_KEY = prevKey;
  });

  const items = Array.from({ length: 45 }, (_, i) =>
    JSON.stringify({
      id: `C${i + 1}`,
      paragraph: `P${(i % 10) + 1}`,
      quote: `Фрагмент текста номер ${i + 1} для проверки соответствия материалам бандла`,
      severity: "low",
    }),
  );
  const bigContent = `{"issues":[${items.join(",")}]}`;
  assert.ok(bigContent.length > 3_500, "JSON должен превышать CONTENT_LOOP_WARMUP_CHARS (3000)");

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    makeSseResponse(
      sseStream([
        `data: ${JSON.stringify({ choices: [{ delta: { reasoning: "Короткое рассуждение." } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: bigContent } }], usage: { cost: 0.001 } })}\n\n`,
        "data: [DONE]\n\n",
      ]),
    )) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const res = await chatText([{ role: "user", content: "check" }], {
    model: "test/content-similar-json",
  });
  assert.equal(res.text, bigContent);
});

test("chatText (SSE): консервативный content-детектор прерывает буквальный повтор длинного блока 6+ раз", async (t) => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  t.after(() => {
    process.env.OPENROUTER_API_KEY = prevKey;
  });

  const prefix = Array.from({ length: 30 }, (_, i) =>
    `{"id":"C${i + 1}","quote":"Уникальная фраза ${i + 1} в тексте поста для заполнения прогрева"},`,
  ).join("");
  const loopBlock =
    '{"quote":"Буквально повторяющийся длинный блок JSON с одной и той же причиной и той же самой формулировкой проблемы в тексте поста","severity":"low","reason":"повтор"},';
  const payload = `${prefix}${loopBlock.repeat(7)}`;
  assert.ok(loopBlock.length >= 120, "период должен быть >= 120 символов");
  assert.ok(payload.length > 3_000, "общая длина должна превышать CONTENT_LOOP_WARMUP_CHARS");

  const chunks: string[] = [];
  for (let i = 0; i < payload.length; i += 200) {
    chunks.push(`data: ${JSON.stringify({ choices: [{ delta: { content: payload.slice(i, i + 200) } }] })}\n\n`);
  }

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => makeSseResponse(sseStream(chunks, true))) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  let caught: unknown = null;
  try {
    await chatText([{ role: "user", content: "check" }], {
      model: "test/content-loop",
      ttftTimeoutMs: 5_000,
      idleTimeoutMs: 5_000,
    });
  } catch (e) {
    caught = e;
  }

  assert.ok(caught instanceof ReasoningLoopError, "должна быть выброшена ReasoningLoopError");
  assert.equal(caught.phase, "content");
  assert.equal(caught.period, loopBlock.length);
  assert.ok(caught.repeats >= 6);
  assert.equal(isRetryableError(caught), false);
});

test("chatWithFallback: при ReasoningLoopError пробует 2-го провайдера, а если зациклились оба — уходит сразу на fallback без возврата на 1-го", async (t) => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  t.after(() => {
    process.env.OPENROUTER_API_KEY = prevKey;
  });

  const warmup = Array.from({ length: 20 }, (_, i) => `Проверка пункта ${i + 1} по тексту поста завершена успешно. `).join("");
  const loopBlock =
    "Подожди, нужно заново проверить абзац P6 на противоречие с бандлом и ещё раз сверить все детали формулировки с источником. ";
  const loopedReasoning = warmup + loopBlock.repeat(6);

  const calls: Array<{ model: string; provider: string }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      model: string;
      provider?: { order?: string[] };
    };
    const prov = body.provider?.order?.[0] ?? "—";
    calls.push({ model: body.model, provider: prov });

    if (body.model === "deepseek/deepseek-v4.1-flash-1214") {
      return makeSseResponse(sseStream(reasoningEvents(loopedReasoning), true));
    }

    return makeSseResponse(
      sseStream([
        `data: ${JSON.stringify({ choices: [{ delta: { content: '{"issues":[]}' } }], usage: { cost: 0.003 } })}\n\n`,
        "data: [DONE]\n\n",
      ]),
    );
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const res = await chatWithFallback([{ role: "user", content: "check" }], {
    case: "compliance",
    responseFormat: { type: "json_object" },
    retryAttempts: 3,
  });

  assert.equal(res.fallback, true, "после зацикливания обоих провайдеров должен сработать fallback");
  assert.equal(res.text, '{"issues":[]}');
  assert.deepEqual(
    calls.map((c) => `${c.model}@${c.provider}`),
    [
      "deepseek/deepseek-v4.1-flash-1214@relace/fp4",
      "deepseek/deepseek-v4.1-flash-1214@deepinfra/fp8",
      "deepseek/deepseek-v4.1-flash-1017@sail-research",
    ],
    "не должно быть 3-й попытки обратно на зациклившийся relace/fp4",
  );
});
