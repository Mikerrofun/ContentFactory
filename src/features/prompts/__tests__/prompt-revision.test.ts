// Точечные unit-тесты инвариантов PromptRevision (BeforeLearningNavigationPlan §6).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createPromptService,
  PromptStaleSeedError,
  validatePromptContent,
  type PromptRegistry,
  type PromptRevisionRecord,
  type PromptRevisionStore,
  type PromptRevisionTx,
  type PromptSwitchEvent,
  type WorkingPromptRow,
} from "../index";

function createInMemoryPromptStore() {
  const revisions = new Map<string, PromptRevisionRecord>();
  const working = new Map<string, WorkingPromptRow>();
  let idSeq = 1;

  const wKey = (r: PromptRegistry, name: string) => `${r}:${name}`;

  const tx: PromptRevisionTx = {
    async lockWorkingRow(registry, name) {
      return working.get(wKey(registry, name)) ?? null;
    },
    async findRevisionById(id) {
      return revisions.get(id) ?? null;
    },
    async findRevisionByHash(registry, name, contentHash) {
      for (const rev of revisions.values()) {
        if (rev.registry === registry && rev.name === name && rev.contentHash === contentHash) return rev;
      }
      return null;
    },
    async findRevisionByVersion(registry, name, version) {
      for (const rev of revisions.values()) {
        if (rev.registry === registry && rev.name === name && rev.version === version) return rev;
      }
      return null;
    },
    async getMaxVersion(registry, name) {
      let max = 0;
      for (const rev of revisions.values()) {
        if (rev.registry === registry && rev.name === name && rev.version > max) max = rev.version;
      }
      return max;
    },
    async createRevision(data) {
      const id = `rev_${idSeq++}`;
      const record: PromptRevisionRecord = { id, ...data };
      revisions.set(id, record);
      return record;
    },
    async updateRevisionSwitchEvents(id, switchEvents: PromptSwitchEvent[]) {
      const rev = revisions.get(id);
      if (rev) rev.switchEvents = [...switchEvents];
    },
    async upsertWorkingRow(registry, data) {
      const key = wKey(registry, data.name);
      const prev = working.get(key);
      working.set(key, {
        id: prev?.id ?? `work_${idSeq++}`,
        name: data.name,
        text: data.text,
        fileVersion: data.fileVersion,
        order: data.order ?? prev?.order ?? null,
        activeRevisionId: data.activeRevisionId,
      });
    },
    async updateWorkingRowOrder(registry, name, order) {
      const row = working.get(wKey(registry, name));
      if (row) row.order = order;
    },
  };

  const store: PromptRevisionStore = {
    transaction: (fn) => fn(tx),
  };

  return { store, revisions, working, wKey };
}

test("PromptRevision: v7 -> v8 -> rollback на v7 -> v9 (MAX+1, baseVersion=7) -> rollback на 1 шаг попадает в v7, пропуская v8", async () => {
  const { store, revisions, working, wKey } = createInMemoryPromptStore();
  const svc = createPromptService(store);

  // Симулируем стартовую версию v7 (backfill)
  const v7Rev: PromptRevisionRecord = {
    id: "rev_007",
    registry: "generation",
    name: "Regeneration_Prompt",
    version: 7,
    baseVersion: null,
    text: "Редактор v7",
    contentHash: "hash_placeholder",
    diffFromPrev: null,
    changeSource: "seed",
    comment: "initial backfill",
    switchEvents: null,
  };
  const { hashPromptText } = await import("../lib/normalize");
  v7Rev.contentHash = hashPromptText(v7Rev.text);
  revisions.set(v7Rev.id, v7Rev);
  working.set(wKey("generation", "Regeneration_Prompt"), {
    id: "work_1",
    name: "Regeneration_Prompt",
    text: v7Rev.text,
    fileVersion: "7",
    order: 1,
    activeRevisionId: v7Rev.id,
  });

  // 1. Новая правка поверх v7 → v8 (baseVersion=7)
  const res8 = await svc.updatePrompt("generation", "Regeneration_Prompt", "Редактор v8 (плохая)", {
    changeSource: "manual",
    comment: "эксперимент",
  });
  assert.equal(res8.status, "created");
  if (res8.status === "created") {
    assert.equal(res8.version, 8);
    assert.equal(res8.baseVersion, 7);
  }

  // 2. Откат на 1 шаг назад: v8 → v7
  const rb1 = await svc.rollbackPrompt("generation", "Regeneration_Prompt", {
    oneStepBack: true,
    reason: "Просел voice_tone",
  });
  assert.equal(rb1.status, "rolled_back");
  if (rb1.status === "rolled_back") {
    assert.equal(rb1.fromVersion, 8);
    assert.equal(rb1.toVersion, 7);
  }
  assert.equal(working.get(wKey("generation", "Regeneration_Prompt"))?.fileVersion, "7");
  // v8 не удалена и хранит событие rolled_back
  const rev8 = [...revisions.values()].find((r) => r.version === 8)!;
  assert.ok(rev8.switchEvents?.some((e) => e.action === "rolled_back" && e.toVersion === 7));

  // 3. Новая правка поверх активной v7 → MUST be v9 (MAX+1, не v8!) и baseVersion=7
  const res9 = await svc.updatePrompt("generation", "Regeneration_Prompt", "Редактор v9 (поверх v7)", {
    changeSource: "seed",
  });
  assert.equal(res9.status, "created");
  if (res9.status === "created") {
    assert.equal(res9.version, 9);
    assert.equal(res9.baseVersion, 7);
    const rev9 = revisions.get(res9.revisionId)!;
    assert.ok(rev9.diffFromPrev?.includes("-Редактор v7"));
    assert.ok(rev9.diffFromPrev?.includes("+Редактор v9 (поверх v7)"));
  }

  // 4. Откат на 1 шаг назад с v9 → ОБЯЗАН попасть в v7 (по baseVersion), перепрыгнув плохую v8!
  const rb2 = await svc.rollbackPrompt("generation", "Regeneration_Prompt", {
    oneStepBack: true,
    reason: "v9 тоже откатываем",
  });
  assert.equal(rb2.status, "rolled_back");
  if (rb2.status === "rolled_back") {
    assert.equal(rb2.fromVersion, 9);
    assert.equal(rb2.toVersion, 7);
  }
  assert.equal(working.get(wKey("generation", "Regeneration_Prompt"))?.fileVersion, "7");
});

test("PromptRevision: no-op при совпадении contentHash (trim + \\r\\n) и защита от забытого .md поверх отката", async () => {
  const { store, revisions } = createInMemoryPromptStore();
  const svc = createPromptService(store);

  const c1 = await svc.updatePrompt("generation", "VOICE", "Строка 1\nСтрока 2", { changeSource: "seed" });
  assert.equal(c1.status, "created");

  // No-op при отличиях только в \r\n и пробелах по краям
  const noop = await svc.updatePrompt("generation", "VOICE", "  Строка 1\r\nСтрока 2\r\n  ", { changeSource: "seed" });
  assert.equal(noop.status, "unchanged");
  assert.equal(noop.version, 1);

  // Создаём v2 и откатываем на v1
  await svc.updatePrompt("generation", "VOICE", "Плохой текст v2", { changeSource: "manual" });
  await svc.rollbackPrompt("generation", "VOICE", { oneStepBack: true, reason: "откат" });

  // Сид старого .md с текстом откатаной v2 без --force-restore → PromptStaleSeedError
  await assert.rejects(
    svc.updatePrompt("generation", "VOICE", "Плохой текст v2", { changeSource: "seed" }),
    (err: unknown) => err instanceof PromptStaleSeedError && err.existingVersion === 2 && err.activeVersion === 1,
  );

  // С явным forceRestore → восстановление v2 без создания дубля строки в PromptRevision
  const countBefore = revisions.size;
  const restored = await svc.updatePrompt("generation", "VOICE", "Плохой текст v2", {
    changeSource: "seed",
    forceRestore: true,
    comment: "вернули вручную",
  });
  assert.equal(restored.status, "restored");
  assert.equal(restored.version, 2);
  assert.equal(revisions.size, countBefore, "восстановление не должно плодить дубль ревизии");
});

test("validatePromptContent: проверяет Base_Prompt секции/плейсхолдеры, Draft_Angles JSON и словари маркеров", () => {
  assert.throws(() => validatePromptContent("Body_Base_Prompt", "без секций {{pillar}} {{description}}"), /## role и ## output/);
  assert.throws(
    () => validatePromptContent("Title_Base_Prompt", "## role\n{{pillar}}\n## output\nстрока"),
    /плейсхолдеры/,
  );
  assert.throws(() => validatePromptContent("Draft_Angles", "не json"), /невалидный JSON/);
  assert.throws(() => validatePromptContent("anti_markers", "просто текст без маркеров"), /ни одного правила/);
});
