// Тесты провайдерной лесенки: плохой ответ провайдера -> следующий провайдер той же модели.
// chatWithFallback тут не импортируем: он тянет env/конфиг генерации и в unit-тесте не нужен —
// его DI-ветка покрыта существующими тестами generation/validation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runProviderFallback } from "../provider-fallback";

test("provider-fallback: первый провайдер дал не-JSON по validate -> второй провайдер той же модели", async () => {
  const seen: string[] = [];
  const { value, provider } = await runProviderFallback(
    async (p) => {
      seen.push(p);
      return p === "a" ? "не json" : '{"ok":true}';
    },
    {
      model: "m",
      provider: { order: ["a", "b"], allow_fallbacks: false },
      validate: (v) => {
        try {
          JSON.parse(String(v));
          return true;
        } catch {
          return false;
        }
      },
    },
  );
  assert.deepEqual(seen, ["a", "b"]);
  assert.equal(provider, "b");
  assert.equal(value, '{"ok":true}');
});

test("provider-fallback: все провайдеры упали -> throw последней ошибки", async () => {
  await assert.rejects(
    runProviderFallback(
      async (p) => {
        throw new Error(`down ${p}`);
      },
      { model: "m", provider: { order: ["a", "b"], allow_fallbacks: false }, retryAttempts: 1 },
    ),
    /down b/,
  );
});

