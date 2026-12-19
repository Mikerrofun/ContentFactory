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
    bio: readDoc("docs/Info_ForGeneration/Markers/biomarkers.md"),
    emotional: readDoc("docs/Info_ForGeneration/Markers/emotional_markers.md"),
    anti: readDoc("docs/Info_ForGeneration/Markers/anti_markers.md"),
    fear: readDoc("docs/Info_ForGeneration/Markers/fear_markers.md"),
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
