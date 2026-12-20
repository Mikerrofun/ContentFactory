import { test } from "node:test";
import assert from "node:assert/strict";
import { createPromptCache, type CachedPromptFile, type PromptCacheFetcher } from "../prompt-cache";
import type { MarkerRule } from "../../../scripts/chunking/lib/markers/regex-markers";

function makeFixture() {
  const genRows: CachedPromptFile[] = [
    { name: "gen_a", text: "text A", fileVersion: "v1" },
    { name: "gen_b", text: "text B", fileVersion: "v2" },
  ];
  const valRows: CachedPromptFile[] = [
    { name: "val_a", text: "val A", fileVersion: "vv1" },
  ];
  const counts = {
    allGen: 0,
    oneGen: 0,
    byNamesGen: 0,
    allVal: 0,
    oneVal: 0,
  };

  let genError: Error | null = null;
  let valError: Error | null = null;
  let genDelayMs = 0;

  const delay = async () => {
    if (genDelayMs > 0) await new Promise((r) => setTimeout(r, genDelayMs));
  };

  const fetcher: PromptCacheFetcher = {
    fetchAllGenerationFiles: async () => {
      counts.allGen += 1;
      await delay();
      if (genError) throw genError;
      return genRows.map((r) => ({ ...r }));
    },
    fetchGenerationFile: async (name) => {
      counts.oneGen += 1;
      return genRows.find((r) => r.name === name) ?? null;
    },
    fetchGenerationFilesByNames: async (names) => {
      counts.byNamesGen += 1;
      const wanted = new Set(names);
      return genRows.filter((r) => wanted.has(r.name));
    },
    fetchAllValidationFiles: async () => {
      counts.allVal += 1;
      if (valError) throw valError;
      return valRows.map((r) => ({ ...r }));
    },
    fetchValidationFile: async (name) => {
      counts.oneVal += 1;
      return valRows.find((r) => r.name === name) ?? null;
    },
  };

  return {
    cache: createPromptCache(fetcher),
    counts,
    genRows,
    valRows,
    setGenError: (err: Error | null) => {
      genError = err;
    },
    setValError: (err: Error | null) => {
      valError = err;
    },
    setGenDelay: (ms: number) => {
      genDelayMs = ms;
    },
  };
}

test("sequential calls within runWithPromptCache fetch each table once lazily", async () => {
  const { cache, counts } = makeFixture();
  await cache.runWithPromptCache(async () => {
    const a = await cache.getGenerationFile("gen_a");
    const b = await cache.getGenerationFile("gen_b");
    assert.equal(a?.text, "text A");
    assert.equal(b?.fileVersion, "v2");
    assert.equal(counts.allGen, 1);
    assert.equal(counts.allVal, 0);

    const v = await cache.getValidationFile("val_a");
    assert.equal(v?.text, "val A");
    assert.equal(counts.allVal, 1);
    assert.equal(counts.oneGen, 0);
    assert.equal(counts.oneVal, 0);
  });
});

test("parallel calls via Promise.all share a single in-flight fetch", async () => {
  const { cache, counts, setGenDelay } = makeFixture();
  setGenDelay(15);

  await cache.runWithPromptCache(async () => {
    const [a, b, list] = await Promise.all([
      cache.getGenerationFile("gen_a"),
      cache.getGenerationFile("gen_b"),
      cache.getGenerationFilesByNames(["gen_a", "gen_b"]),
    ]);
    assert.equal(a?.name, "gen_a");
    assert.equal(b?.name, "gen_b");
    assert.equal(list.length, 2);
  });

  assert.equal(counts.allGen, 1);
});

test("failed fetch clears cache slot so subsequent retry succeeds", async () => {
  const { cache, counts, setGenError, setValError } = makeFixture();

  await cache.runWithPromptCache(async () => {
    setGenError(new Error("neon timeout"));
    await assert.rejects(() => cache.getGenerationFile("gen_a"), /neon timeout/);
    assert.equal(counts.allGen, 1);

    setGenError(null);
    const recovered = await cache.getGenerationFile("gen_a");
    assert.equal(recovered?.text, "text A");
    assert.equal(counts.allGen, 2);

    setValError(new Error("val boom"));
    await assert.rejects(() => cache.getValidationFile("val_a"), /val boom/);
    setValError(null);
    const valRecovered = await cache.getValidationFile("val_a");
    assert.equal(valRecovered?.text, "val A");
    assert.equal(counts.allVal, 2);
  });
});

test("independent runWithPromptCache scopes are isolated from each other", async () => {
  const { cache, counts, genRows } = makeFixture();

  const first = await cache.runWithPromptCache(() => cache.getGenerationFile("gen_a"));
  genRows[0].text = "updated A";
  const second = await cache.runWithPromptCache(() => cache.getGenerationFile("gen_a"));

  assert.equal(first?.text, "text A");
  assert.equal(second?.text, "updated A");
  assert.equal(counts.allGen, 2);
});

test("nested runWithPromptCache reuses the outer store", async () => {
  const { cache, counts, genRows } = makeFixture();

  await cache.runWithPromptCache(async () => {
    const outer = await cache.getGenerationFile("gen_a");
    genRows[0].text = "changed mid-run";
    const inner = await cache.runWithPromptCache(() => cache.getGenerationFile("gen_a"));
    assert.equal(outer?.text, "text A");
    assert.equal(inner?.text, "text A");
  });

  assert.equal(counts.allGen, 1);
});

test("missing files return null and getGenerationFilesByNames skips missing and deduplicates", async () => {
  const { cache, counts } = makeFixture();

  await cache.runWithPromptCache(async () => {
    assert.equal(await cache.getGenerationFile("missing"), null);
    assert.equal(await cache.getValidationFile("missing"), null);
    assert.deepEqual(await cache.getGenerationFilesByNames([]), []);

    const rows = await cache.getGenerationFilesByNames(["gen_a", "missing", "gen_a", "gen_b"]);
    assert.deepEqual(
      rows.map((r) => r.name),
      ["gen_a", "gen_b"],
    );
  });

  assert.equal(counts.allGen, 1);
  assert.equal(counts.allVal, 1);
});

test("outside context uses targeted queries directly without full-table caching", async () => {
  const { cache, counts } = makeFixture();

  assert.equal((await cache.getGenerationFile("gen_a"))?.text, "text A");
  assert.equal((await cache.getGenerationFile("gen_a"))?.text, "text A");
  assert.equal(counts.oneGen, 2);
  assert.equal(counts.allGen, 0);

  assert.equal((await cache.getValidationFile("val_a"))?.text, "val A");
  assert.equal(counts.oneVal, 1);
  assert.equal(counts.allVal, 0);

  assert.deepEqual(await cache.getGenerationFilesByNames([]), []);
  assert.equal(counts.byNamesGen, 0);

  const subset = await cache.getGenerationFilesByNames(["gen_b", "missing"]);
  assert.deepEqual(
    subset.map((r) => r.name),
    ["gen_b"],
  );
  assert.equal(counts.byNamesGen, 1);
});

test("getCachedMarkerRules caches promise in context, resets on reject, and bypasses outside context", async () => {
  const { cache } = makeFixture();
  const sampleRule: MarkerRule = { key: "fear", label: "test", re: /test/ };
  let builds = 0;
  let shouldFail = false;

  const build = async () => {
    builds += 1;
    await new Promise((r) => setTimeout(r, 10));
    if (shouldFail) throw new Error("marker fail");
    return [sampleRule];
  };

  // Outside context: calls build each time
  await cache.getCachedMarkerRules(build);
  await cache.getCachedMarkerRules(build);
  assert.equal(builds, 2);

  // Inside context: parallel calls share one build; error resets slot
  builds = 0;
  await cache.runWithPromptCache(async () => {
    shouldFail = true;
    await assert.rejects(() => cache.getCachedMarkerRules(build), /marker fail/);
    assert.equal(builds, 1);

    shouldFail = false;
    const [r1, r2] = await Promise.all([
      cache.getCachedMarkerRules(build),
      cache.getCachedMarkerRules(build),
    ]);
    assert.deepEqual(r1, [sampleRule]);
    assert.strictEqual(r1, r2);
    assert.equal(builds, 2);
  });
});
