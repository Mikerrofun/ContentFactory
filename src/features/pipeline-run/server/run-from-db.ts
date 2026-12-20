// Сборка полного прогона из БД для сравнения (read-only, без записи).
// Используется GET /api/runs/[id] (просмотр) и POST /api/compare (GLM 5.3).
// Бэкенд-пайплайн не трогаем: только чтение PipelineRun + дочерних артефактов.
import { prisma } from "@/db/prisma";
import { applyPunctuationEdits, type ApplicablePunctuationDiff } from "@/shared/lib/punctuation/apply-edits";

export interface RunFromDbPayload {
  id: string;
  type: string;
  anchorId: string | null;
  topic: string | null;
  format: string | null;
  status: string;
  error: string | null;
  costs: unknown;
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
      promptFileVersion: string;
      drafts: unknown;
      steps: Array<{
        step: number;
        leftLabel: string;
        rightLabel: string;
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
    bestExampleIds: unknown;
    model: string | null;
    promptVersion: string | null;
    cost: number | null;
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
    cost: number | null;
  } | null;
}

export async function getRunFromDb(id: string): Promise<RunFromDbPayload | null> {
  const run = await prisma.pipelineRun.findUnique({
    where: { id },
    include: {
      bundle: true,
      eval: true,
      post: {
        include: {
          promptFiles: { orderBy: { createdAt: "asc" }, select: { name: true, version: true } },
          draftJudge: { include: { steps: { orderBy: { step: "asc" } } } },
        },
      },
      validations: { orderBy: { createdAt: "desc" }, take: 1 },
      regenerations: { orderBy: { createdAt: "desc" }, take: 1 },
      punctuations: { orderBy: { createdAt: "desc" }, take: 1 },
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

  return {
    id: run.id,
    type: run.type,
    anchorId: run.anchorId,
    topic: run.topic,
    format: run.format,
    status: run.status,
    error: run.error,
    costs: run.costs ?? null,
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
          promptFiles: run.post.promptFiles,
          draftJudge: run.post.draftJudge
            ? {
                winnerLabel: run.post.draftJudge.winnerLabel,
                promptFileVersion: run.post.draftJudge.promptFileVersion,
                drafts: run.post.draftJudge.drafts,
                steps: run.post.draftJudge.steps.map((s) => ({
                  step: s.step,
                  leftLabel: s.leftLabel,
                  rightLabel: s.rightLabel,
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
        }
      : null,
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
          bestExampleIds: regeneration.bestExampleIds ?? null,
          model: regeneration.model,
          promptVersion: regeneration.promptVersion,
          cost: regeneration.cost,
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
          cost: punctuation.cost,
        }
      : null,
  };
}

// ─────────────────────────── СЕРИАЛИЗАЦИЯ ДЛЯ GLM ───────────────────────────

const MAX_RUN_CHARS = 80_000;

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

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
  const rec = asRecord(costs);
  if (!rec) return 0;
  let total = 0;
  for (const v of Object.values(rec)) {
    if (typeof v === "number" && Number.isFinite(v)) total += v;
  }
  return total;
}

// Полный текстовый дамп прогона (аналог «копировать карточку»): все шаги,
// включая контекст бандла и финальный текст. Обрезается по MAX_RUN_CHARS.
export function serializeRunForCompare(run: RunFromDbPayload): string {
  const parts: string[] = [];
  const push = (s: string) => parts.push(s);

  push(`ПРОГОН ${run.id}`);
  push(`Пиллар: ${run.type.toUpperCase()} · Якорь: ${run.anchorId ?? "—"}${run.anchor?.topic ? ` (${run.anchor.topic})` : ""} · Статус: ${run.status} · Дата: ${run.createdAt}`);
  if (run.topic) push(`Тема: ${run.topic}`);
  if (run.format) push(`Формат: ${run.format}`);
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
      push(`Шаг ${s.step}: ${s.leftLabel} vs ${s.rightLabel} → победил ${s.winnerLabel}`);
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

  push("\n--- TITLE ---");
  push(run.post?.title?.trim() ? `Заголовок: ${run.post.title}` : "(нет данных)");

  push("\n--- FINAL ---");
  if (run.post) {
    const baseBody =
      run.regeneration?.status === "done" && run.regeneration.regeneratedText?.trim()
        ? run.regeneration.regeneratedText
        : run.post.body;
    const finalBody =
      run.punctuation?.status === "done" && run.punctuation.diff
        ? applyPunctuationEdits(baseBody, run.punctuation.diff as ApplicablePunctuationDiff)
        : baseBody;
    push(run.post.title?.trim() ? `${run.post.title}\n\n${finalBody}` : finalBody);
  } else {
    push("(нет данных)");
  }

  const dump = parts.join("\n");
  if (dump.length <= MAX_RUN_CHARS) return dump;
  return `${dump.slice(0, MAX_RUN_CHARS)}\n\n[…обрезано: прогон длиннее ${MAX_RUN_CHARS} символов]`;
}
