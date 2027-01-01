// Сборка полного прогона из БД для сравнения и загрузки карточек (read-only).
// Читает финал строго из PipelineRun.finalTitle/finalBody,
// promptFiles — из PipelineRun.promptSnapshot,
// ValidationRun — строго с фильтром targetKind: "generated", совмещая PipelineRun.costs + ValidationRun.costs.
import { prisma } from "@/db/prisma";
import { mergePipelineAndValidationCosts, normalizeStepCostsMap, sumFlatStepCosts } from "@/shared/lib/costs";
import { configuredPromptFileNames } from "@/features/generation/lib/prompt-file-usage";
import { TITLE_FILE_NAMES } from "@/features/generation/title/config/title.config";

export interface RunFromDbPayload {
  id: string;
  source: string;
  modelProfile: string | null;
  type: string;
  anchorId: string | null;
  topic: string | null;
  status: string;
  finalTitle: string | null;
  finalBody: string | null;
  error: string | null;
  stepErrors: unknown;
  costs: unknown;
  promptSnapshot: unknown;
  durationMs: number | null;
  finishedAt: string | null;
  createdAt: string;
  anchor: { id: string; type: string; topic: string | null } | null;
  bundle: {
    context: string;
    chunks: unknown;
    composition: unknown;
    counters: unknown;
    proxy: unknown;
    truncated: boolean;
    trace: unknown;
  } | null;
  eval: {
    coherence: number | null;
    coverage: number | null;
    legibility: number | null;
    noise: number | null;
    composite: number | null;
    reasoning: unknown;
    judgeModel: string | null;
    error: boolean;
    errorMsg: string | null;
  } | null;
  post: {
    title: string;
    body: string;
    model: string;
    fallback: boolean;
    status: string;
    promptDraft: string | null;
    prompt: string | null;
    promptFiles: Array<{ name: string; version: string }>;
    draftJudge: {
      winnerLabel: string;
      winnerAngleId: string | null;
      winnerInstruction: string | null;
      promptFileVersion: string;
      drafts: unknown;
      steps: Array<{
        step: number;
        leftLabel: string;
        rightLabel: string;
        thirdLabel: string | null;
        winnerLabel: string;
        justification: string;
      }>;
    } | null;
  } | null;
  validation: {
    analysis: unknown;
    checks: unknown;
    verdict: string | null;
    summary: unknown;
    costs: unknown;
    durationMs: number | null;
    error: string | null;
    stepErrors: unknown;
  } | null;
  titleMeta: {
    model: string | null;
    files: Array<{ name: string; version: string }>;
  } | null;
  regeneration: {
    id: string;
    status: string;
    mode: string | null;
    usedFullBundle: boolean;
    oldText: string;
    regeneratedText: string | null;
    diff: unknown;
    inputIssues: unknown;
    fixes: unknown;
    bestExampleIds: unknown;
    model: string | null;
    promptVersion: string | null;
  } | null;
  punctuation: {
    id: string;
    status: string;
    diff: unknown;
    errorCount: number;
    score: number | null;
    durationMs: number | null;
    model: string | null;
    promptVersion: string | null;
  } | null;
  depletion: {
    id: string;
    target: string;
    status: string;
    costs: unknown;
    stepErrors: unknown;
    durationMs: number | null;
    postFacts: unknown;
    statsJson: unknown;
    createdAt: string;
    ledgerEntries: Array<{
      id: string;
      chunkId: string;
      role: string;
      status: string;
      plannedDelta: number;
      plannedBodyBonus: number;
      plannedFactsUsed: unknown;
      plannedBundleHit: boolean;
      plannedCooldownTier: string;
      plannedCooldownDays: number | null;
      plannedCooldownUntil: string | null;
      factMatches: unknown;
    }>;
  } | null;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function promptFilesFromSnapshot(
  snapshot: unknown,
  onlyNames?: readonly string[],
): Array<{ name: string; version: string }> {
  const rec = asRecord(snapshot);
  if (!rec) return [];
  const generation = asRecord(rec.generation);
  if (!generation) return [];
  const out: Array<{ name: string; version: string }> = [];
  if (onlyNames && onlyNames.length > 0) {
    for (const name of onlyNames) {
      const ver = generation[name];
      if (typeof ver === "number" || typeof ver === "string") {
        out.push({ name, version: String(ver) });
      }
    }
    return out;
  }
  for (const [name, ver] of Object.entries(generation)) {
    if (typeof ver === "number" || typeof ver === "string") {
      out.push({ name, version: String(ver) });
    }
  }
  return out;
}

export async function getRunFromDb(id: string): Promise<RunFromDbPayload | null> {
  const run = await prisma.pipelineRun.findUnique({
    where: { id },
    include: {
      bundle: true,
      eval: true,
      post: {
        include: {
          draftJudge: { include: { steps: { orderBy: { step: "asc" } } } },
        },
      },
      // Фильтр targetKind: "generated" обязателен — исключает будущие human_final прогоны валидации.
      validations: { where: { targetKind: "generated" }, orderBy: { createdAt: "desc" }, take: 1 },
      regenerations: { orderBy: { createdAt: "desc" }, take: 1 },
      punctuations: { orderBy: { createdAt: "desc" }, take: 1 },
      depletionRuns: {
        orderBy: { createdAt: "desc" },
        take: 1,
        include: {
          ledgerEntries: {
            orderBy: [{ role: "asc" }, { chunkId: "asc" }],
          },
        },
      },
    },
  });
  if (!run) return null;

  const anchor = run.anchorId
    ? await prisma.chunk.findUnique({
        where: { id: run.anchorId },
        select: { id: true, type: true, topic: true },
      })
    : null;

  const validation = run.validations[0] ?? null;
  const regeneration = run.regenerations[0] ?? null;
  const punctuation = run.punctuations[0] ?? null;
  const depletion = run.depletionRuns[0] ?? null;
  const bodyPromptFiles = promptFilesFromSnapshot(run.promptSnapshot, configuredPromptFileNames());
  const promptFiles = bodyPromptFiles.length > 0 ? bodyPromptFiles : promptFilesFromSnapshot(run.promptSnapshot);
  const titleCostEntry = normalizeStepCostsMap(run.costs, ["title"]).title;
  const titleFiles = promptFilesFromSnapshot(run.promptSnapshot, TITLE_FILE_NAMES);
  const titleMeta =
    titleCostEntry?.model || titleFiles.length > 0
      ? { model: titleCostEntry?.model ?? null, files: titleFiles }
      : null;
  const mergedCosts = mergePipelineAndValidationCosts(run.costs, validation?.costs, depletion?.costs);

  return {
    id: run.id,
    source: run.source,
    modelProfile: run.modelProfile ?? null,
    type: run.type,
    anchorId: run.anchorId,
    topic: run.topic,
    status: run.status,
    finalTitle: run.finalTitle ?? null,
    finalBody: run.finalBody ?? null,
    error: run.error,
    stepErrors: run.stepErrors ?? null,
    costs: mergedCosts,
    promptSnapshot: run.promptSnapshot ?? null,
    durationMs: run.durationMs ?? null,
    finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
    createdAt: run.createdAt.toISOString(),
    anchor: anchor ? { id: anchor.id, type: anchor.type, topic: anchor.topic } : null,
    bundle: run.bundle
      ? {
          context: run.bundle.context,
          chunks: run.bundle.chunks,
          composition: run.bundle.composition,
          counters: run.bundle.counters,
          proxy: run.bundle.proxy,
          truncated: run.bundle.truncated,
          trace: run.bundle.trace ?? null,
        }
      : null,
    eval: run.eval
      ? {
          coherence: run.eval.coherence,
          coverage: run.eval.coverage,
          legibility: run.eval.legibility,
          noise: run.eval.noise,
          composite: run.eval.composite,
          reasoning: run.eval.reasoning ?? null,
          judgeModel: run.eval.judgeModel,
          error: run.eval.error,
          errorMsg: run.eval.errorMsg,
        }
      : null,
    post: run.post
      ? {
          title: run.post.title,
          body: run.post.body,
          model: run.post.model,
          fallback: run.post.fallback,
          status: run.post.status,
          promptDraft: run.post.promptDraft,
          prompt: run.post.prompt,
          promptFiles,
          draftJudge: run.post.draftJudge
            ? {
                winnerLabel: run.post.draftJudge.winnerLabel,
                winnerAngleId: run.post.draftJudge.winnerAngleId ?? null,
                winnerInstruction: run.post.draftJudge.winnerInstruction ?? null,
                promptFileVersion: run.post.draftJudge.promptFileVersion,
                drafts: run.post.draftJudge.drafts,
                steps: run.post.draftJudge.steps.map((s) => ({
                  step: s.step,
                  leftLabel: s.leftLabel,
                  rightLabel: s.rightLabel,
                  thirdLabel: s.thirdLabel ?? null,
                  winnerLabel: s.winnerLabel,
                  justification: s.justification,
                })),
              }
            : null,
        }
      : null,
    validation: validation
      ? {
          analysis: validation.analysis,
          checks: validation.checks,
          verdict: validation.verdict ?? null,
          summary: validation.summary ?? null,
          costs: validation.costs ?? null,
          durationMs: validation.durationMs ?? null,
          error: validation.error ?? null,
          stepErrors: validation.stepErrors ?? null,
        }
      : null,
    titleMeta,
    regeneration: regeneration
      ? {
          id: regeneration.id,
          status: regeneration.status,
          mode: regeneration.mode,
          usedFullBundle: regeneration.usedFullBundle,
          oldText: regeneration.oldText,
          regeneratedText: regeneration.regeneratedText,
          diff: regeneration.diff ?? null,
          inputIssues: regeneration.inputIssues,
          fixes: regeneration.fixes ?? null,
          bestExampleIds: regeneration.bestExampleIds ?? null,
          model: regeneration.model,
          promptVersion: regeneration.promptVersion,
        }
      : null,
    punctuation: punctuation
      ? {
          id: punctuation.id,
          status: punctuation.status,
          diff: punctuation.diff ?? null,
          errorCount: punctuation.errorCount,
          score: punctuation.score,
          durationMs: punctuation.durationMs,
          model: punctuation.model,
          promptVersion: punctuation.promptVersion,
        }
      : null,
    depletion: depletion
      ? {
          id: depletion.id,
          target: depletion.target,
          status: depletion.status,
          costs: depletion.costs ?? null,
          stepErrors: depletion.stepErrors ?? null,
          durationMs: depletion.durationMs ?? null,
          postFacts: depletion.postFacts ?? null,
          statsJson: depletion.statsJson ?? null,
          createdAt: depletion.createdAt.toISOString(),
          ledgerEntries: depletion.ledgerEntries.map((e) => ({
            id: e.id,
            chunkId: e.chunkId,
            role: e.role,
            status: e.status,
            plannedDelta: e.plannedDelta,
            plannedBodyBonus: e.plannedBodyBonus,
            plannedFactsUsed: e.plannedFactsUsed ?? null,
            plannedBundleHit: e.plannedBundleHit,
            plannedCooldownTier: e.plannedCooldownTier,
            plannedCooldownDays: e.plannedCooldownDays ?? null,
            plannedCooldownUntil: e.plannedCooldownUntil ? e.plannedCooldownUntil.toISOString() : null,
            factMatches: e.factMatches ?? null,
          })),
        }
      : null,
  };
}

// ─────────────────────────── СЕРИАЛИЗАЦИЯ ДЛЯ GLM ───────────────────────────

const MAX_RUN_CHARS = 80_000;

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function jsonBlock(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

function sumCosts(costs: unknown): number {
  return sumFlatStepCosts(costs);
}

export function serializeRunForCompare(run: RunFromDbPayload): string {
  const parts: string[] = [];
  const push = (s: string) => parts.push(s);

  push(`ПРОГОН ${run.id}`);
  push(
    `Пиллар: ${run.type.toUpperCase()} · Якорь: ${run.anchorId ?? "—"}${run.anchor?.topic ? ` (${run.anchor.topic})` : ""} · Статус: ${run.status} · Дата: ${run.createdAt}`,
  );
  if (run.topic) push(`Тема: ${run.topic}`);
  if (run.error) push(`Ошибка: ${run.error}`);
  push(`Стоимость: $${sumCosts(run.costs).toFixed(4)} · по шагам: ${jsonBlock(run.costs)}`);

  push("\n--- BUNDLE (retrieve) ---");
  if (run.bundle) {
    push(`Truncated: ${run.bundle.truncated}`);
    push(`Composition: ${jsonBlock(run.bundle.composition)}`);
    push(`Counters: ${jsonBlock(run.bundle.counters)}`);
    push(`Proxy: ${jsonBlock(run.bundle.proxy)}`);
    push("Чанки:");
    for (const c of asArray(run.bundle.chunks)) {
      const rec = asRecord(c);
      if (!rec) continue;
      push(`- ${String(rec.id ?? "?")} · ${String(rec.type ?? "?")} · role=${String(rec.role ?? "?")} · score=${String(rec.score ?? "?")}`);
    }
    if (run.bundle.trace) push(`Trace: ${jsonBlock(run.bundle.trace)}`);
    push(`Контекст:\n${run.bundle.context}`);
  } else {
    push("(нет данных)");
  }

  push("\n--- EVAL (evalKit) ---");
  if (run.eval) {
    if (run.eval.error) {
      push(`judge упал: ${run.eval.errorMsg ?? "без сообщения"}`);
    } else {
      push(`coherence=${run.eval.coherence} coverage=${run.eval.coverage} legibility=${run.eval.legibility} noise=${run.eval.noise} composite=${run.eval.composite}`);
      push(`judgeModel=${run.eval.judgeModel ?? "—"}`);
      push(`Reasoning: ${jsonBlock(run.eval.reasoning)}`);
    }
  } else {
    push("(нет данных)");
  }

  push("\n--- ASSEMBLED (G1) ---");
  if (run.post) {
    push(`Промпт-файлы: ${run.post.promptFiles.map((f) => `${f.name}@${f.version}`).join(", ") || "—"}`);
    if (run.post.promptDraft) push(`Собранный промпт (G1):\n${run.post.promptDraft}`);
  } else {
    push("(нет данных)");
  }

  push("\n--- CLEANED (G2) ---");
  if (run.post?.prompt) {
    push(`Очищенный промпт (G2):\n${run.post.prompt}`);
  } else {
    push("(нет данных)");
  }

  push("\n--- DRAFTS (G3 ×3) ---");
  const drafts = asArray(run.post?.draftJudge?.drafts);
  if (drafts.length > 0) {
    for (const d of drafts) {
      const rec = asRecord(d);
      if (!rec) continue;
      push(`Драфт ${String(rec.label ?? "?")} · angle=${String(rec.angleId ?? "?")} · pillars=${jsonBlock(rec.pillars)} · temp=${String(rec.temperature ?? "?")} · model=${String(rec.model ?? "?")}${rec.fallback ? " · FALLBACK" : ""}`);
      push(String(rec.text ?? ""));
      push("");
    }
  } else {
    push("(нет данных)");
  }

  push("\n--- JUDGE (G4/G5) ---");
  if (run.post?.draftJudge) {
    push(`Победитель: драфт ${run.post.draftJudge.winnerLabel || "—"} · promptFileVersion=${run.post.draftJudge.promptFileVersion}`);
    for (const s of run.post.draftJudge.steps) {
      if (s.step === 4 || s.thirdLabel) {
        push(
          `Шаг ${s.step} (тай-брейк ×3): ${s.leftLabel} vs ${s.rightLabel}${s.thirdLabel ? ` vs ${s.thirdLabel}` : ""} → победил ${s.winnerLabel}`,
        );
      } else {
        push(`Шаг ${s.step}: ${s.leftLabel} vs ${s.rightLabel} → победил ${s.winnerLabel}`);
      }
      push(`Обоснование: ${s.justification}`);
    }
  } else {
    push("(нет данных)");
  }

  push("\n--- VALIDATION ---");
  if (run.validation) {
    push(`Вердикт: ${run.validation.verdict ?? "—"}`);
    push(`Checks: ${jsonBlock(run.validation.checks)}`);
    push(`Analysis (паспорт): ${jsonBlock(run.validation.analysis)}`);
    if (run.validation.summary) push(`Summary: ${jsonBlock(run.validation.summary)}`);
  } else {
    push("(нет данных)");
  }

  push("\n--- REGENERATION ---");
  if (run.regeneration) {
    push(
      `Статус: ${run.regeneration.status} · Режим: ${run.regeneration.mode ?? "—"} · Модель: ${run.regeneration.model ?? "—"} · Полный бандл: ${run.regeneration.usedFullBundle}`,
    );
    if (run.regeneration.regeneratedText) {
      push(`Перегенерированный текст:\n${run.regeneration.regeneratedText}`);
    }
    if (run.regeneration.diff) push(`Diff: ${jsonBlock(run.regeneration.diff)}`);
    if (run.regeneration.fixes) push(`Fixes: ${jsonBlock(run.regeneration.fixes)}`);
  } else {
    push("(нет данных)");
  }

  push("\n--- PUNCTUATION ---");
  if (run.punctuation) {
    push(
      `Статус: ${run.punctuation.status} · Score: ${run.punctuation.score ?? "—"} · Ошибок: ${run.punctuation.errorCount} · Длительность: ${run.punctuation.durationMs ?? "—"} мс · Модель: ${run.punctuation.model ?? "—"}`,
    );
    if (run.punctuation.diff) push(`Diff: ${jsonBlock(run.punctuation.diff)}`);
  } else {
    push("(нет данных)");
  }

  const resolvedTitle = run.finalTitle?.trim() || "";
  push("\n--- TITLE ---");
  push(resolvedTitle ? `Заголовок: ${resolvedTitle}` : "(нет данных)");

  push("\n--- FINAL ---");
  if (run.finalBody?.trim()) {
    push(resolvedTitle ? `${resolvedTitle}\n\n${run.finalBody}` : run.finalBody);
  } else {
    push("(нет данных)");
  }

  push("\n--- DEPLETION ---");
  if (run.depletion) {
    push(
      `Статус: ${run.depletion.status} · target=${run.depletion.target} · записей: ${run.depletion.ledgerEntries.length} · длительность: ${run.depletion.durationMs ?? "—"} мс`,
    );
    for (const entry of run.depletion.ledgerEntries) {
      push(
        `- ${entry.chunkId} · role=${entry.role} · delta=${entry.plannedDelta} · bodyBonus=${entry.plannedBodyBonus} · cooldown=${entry.plannedCooldownTier}(${entry.plannedCooldownDays ?? 0}d)`,
      );
    }
  } else {
    push("(нет данных)");
  }

  const dump = parts.join("\n");
  if (dump.length <= MAX_RUN_CHARS) return dump;
  return `${dump.slice(0, MAX_RUN_CHARS)}\n\n[…обрезано: прогон длиннее ${MAX_RUN_CHARS} символов]`;
}
