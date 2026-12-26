import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildMarkerRules, detectMarkers } from "@/scripts/chunking/lib/markers/regex-markers";

function readDoc(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), "utf8");
}

test("regex-markers: обновлённые biomarkers/emotional_markers/anti_markers/fear_markers успешно парсятся", () => {
  const rules = buildMarkerRules({
    bio: readDoc("docs/Info_ForGeneration/generation/markers/biomarkers.md"),
    emotional: readDoc("docs/Info_ForGeneration/generation/markers/emotional_markers.md"),
    anti: readDoc("docs/Info_ForGeneration/generation/markers/anti_markers.md"),
    fear: readDoc("docs/Info_ForGeneration/generation/markers/fear_markers.md"),
  });

  const byKey = {
    bio: rules.filter((r) => r.key === "bio").length,
    emotional: rules.filter((r) => r.key === "emotional").length,
    anti: rules.filter((r) => r.key === "anti").length,
    fear: rules.filter((r) => r.key === "fear").length,
  };

  assert.ok(byKey.bio >= 50, `ожидали >= 50 bio-правил, получили ${byKey.bio}`);
  assert.ok(byKey.emotional >= 30, `ожидали >= 30 emotional-правил, получили ${byKey.emotional}`);
  assert.ok(byKey.anti >= 40, `ожидали >= 40 anti-правил, получили ${byKey.anti}`);
  assert.ok(byKey.fear >= 20, `ожидали >= 20 fear-правил, получили ${byKey.fear}`);

  // Проверка реального срабатывания и исключений IT-профессий из biomarkers.md.
  const hit = detectMarkers(
    "Обычный учитель в 45 лет боялся начинать, но не использовал конверсия и масштабирование.",
    rules,
  );
  assert.ok(hit.bio.includes("учитель"), "должен сработать bio-маркер «учитель»");
  assert.ok(hit.bio.includes("в n лет"), "должен сработать числовой bio-маркер «в N лет»");
  assert.ok(hit.emotional.includes("боялся"), "должен сработать emotional-маркер «боялся»");
  assert.ok(hit.anti.includes("конверсия"), "должен сработать anti-маркер «конверсия»");

  const excluded = detectMarkers("Программист и айтишник обсуждали продакт-дизайн.", rules);
  assert.equal(excluded.bio.length, 0, "исключённые IT-профессии не должны срабатывать как bio-маркеры");
});

test("regex-markers: короткие маркеры (≤4) матчатся строго, 5-буквенные не режутся до 3 букв", () => {
  const rules = buildMarkerRules({
    bio: "",
    emotional: "",
    fear: "",
    anti: [
      "- «прод», «дроп», «урок», «YMYL»",
      "- «домен», «вывод», «оффер», «релиз», «фронт»",
    ].join("\n"),
  });

  const falsePositives = detectMarkers(
    "Я долго продумывал план, построил дом и вышел домой, увидел вывоз мусора, зашёл в офлайн и вспомнил религию. Уроки прошли спокойно, ничего не дропнул.",
    rules,
  );
  assert.deepEqual(falsePositives.anti, [], "не должно быть ложных префиксных срабатываний");

  const realHits = detectMarkers(
    "Выкатили на прод, купили дроп и домена, проверили ymyl-факторы, сделали выводы, релизы и офферы.",
    rules,
  );
  assert.ok(realHits.anti.includes("прод"));
  assert.ok(realHits.anti.includes("дроп"));
  assert.ok(realHits.anti.includes("ymyl"));
  assert.ok(realHits.anti.includes("домен"));
  assert.ok(realHits.anti.includes("вывод"));
  assert.ok(realHits.anti.includes("релиз"));
  assert.ok(realHits.anti.includes("оффер"));
});
