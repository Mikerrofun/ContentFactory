// Полный текстовый дамп прогона/шага для скачивания файлом.
// Собирается из данных (RunState), а не из DOM: в файл попадает всё, что есть
// в модели, включая поля, которые UI не показывает (perType, trace.items,
// metrics.paragraphs, cost шага judge, metrics/basePromptVersion/error чекеров,
// подэтапы валидации и т.д.). В конце — сырой JSON как страховка от потерь.
import type {
  AssembledData,
  BundleData,
  CheckerConclusionView,
  CleanedData,
  DraftsData,
  EvalData,
  FinalData,
  JudgeData,
  PassportView,
  RunState,
  StepId,
  TitleData,
  ValidationData,
  ValidationSummaryView,
} from "../model/types";
import {
  STEP_LABELS,
  STEP_ORDER,
  VALIDATION_STEP_LABELS,
  VALIDATION_STEP_ORDER,
  formatCost,
  sumStepCosts,
} from "../config";

export interface RunDumpExtras {
  createdAt?: string;
  dbStatus?: string;
  topic?: string | null;
  format?: string | null;
  postStatus?: string | null;
  anchor?: { id: string; type: string; topic: string | null } | null;
  promptDraft?: string | null;
  prompt?: string | null;
}

const DASH = "—";
const NO_DATA = "(данных шага нет)";

function val(v: unknown): string {
  if (v === null || v === undefined || v === "") return DASH;
  return String(v);
}

function num(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  return String(v);
}

function json(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

function indent(text: string, prefix = "  "): string {
  return text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

function costText(cost: number | null | undefined): string {
  return cost == null ? DASH : formatCost(cost);
}

function formatBundle(d: BundleData): string {
  const out: string[] = [];
  out.push(`truncated: ${d.truncated}`);
  out.push(`anchor: ${d.chunks.find((c) => c.role === "anchor")?.id ?? DASH}`);

  out.push(`proxy.typeCoverage: ${d.proxy.typeCoverage}`);
  out.push(`proxy.nearDupSurvived: ${d.proxy.nearDupSurvived}`);
  out.push(`proxy.paragraphDupSurvived: ${d.proxy.paragraphDupSurvived}`);
  out.push(`proxy.perType:`);
  const perType = Object.entries(d.proxy.perType);
  if (perType.length === 0) out.push(`  ${DASH}`);
  for (const [k, v] of perType) out.push(`  ${k}: ${v}`);

  out.push(`composition:`);
  const composition = Object.entries(d.composition);
  if (composition.length === 0) out.push(`  ${DASH}`);
  for (const [k, v] of composition) out.push(`  ${k}: ${v}`);

  out.push(`counters:`);
  const counters = Object.entries(d.counters);
  if (counters.length === 0) out.push(`  ${DASH}`);
  for (const [k, v] of counters) out.push(`  ${k}: ${v}`);

  out.push(`chunks (${d.chunks.length}):`);
  if (d.chunks.length === 0) out.push(`  ${DASH}`);
  d.chunks.forEach((c, i) => {
    out.push(`  ${i + 1}. ${c.id} · type=${c.type} · role=${c.role} · score=${c.score}`);
  });

  out.push(`trace: ${d.trace ? `${d.trace.length} стадий` : DASH}`);
  if (d.trace) {
    d.trace.forEach((stage) => {
      out.push(`  стадия ${stage.stage} (${stage.items.length}):`);
      if (stage.items.length === 0) out.push(`    ${DASH}`);
      stage.items.forEach((item, i) => {
        out.push(`    ${i + 1}. ${item.id} · type=${item.type} · score=${item.score}`);
      });
    });
  }

  out.push(`context (${d.context.length} симв.):`);
  out.push(d.context || DASH);
  return out.join("\n");
}

function formatEval(d: EvalData): string {
  const out: string[] = [];
  out.push(`coherence: ${num(d.coherence)}`);
  out.push(`coverage: ${num(d.coverage)}`);
  out.push(`legibility: ${num(d.legibility)}`);
  out.push(`noise: ${num(d.noise)}`);
  out.push(`composite: ${num(d.composite)}`);
  out.push(`judgeModel: ${val(d.judgeModel)}`);
  out.push(`error: ${val(d.error)}`);
  out.push(`reasoning:`);
  const reasoning = d.reasoning ? Object.entries(d.reasoning) : [];
  if (reasoning.length === 0) out.push(`  ${DASH}`);
  for (const [k, v] of reasoning) out.push(`  ${k}: ${v}`);
  return out.join("\n");
}

function formatAssembled(d: AssembledData): string {
  const out: string[] = [`промпт-файлы (${d.promptFiles.length}):`];
  if (d.promptFiles.length === 0) out.push(`  ${DASH}`);
  d.promptFiles.forEach((f, i) => out.push(`  ${i + 1}. ${f.name} · version=${f.version}`));
  return out.join("\n");
}

function formatCleaned(d: CleanedData): string {
  const out: string[] = [];
  out.push(`ok: ${d.ok}`);
  out.push(`percent: ${num(d.percent)}`);
  out.push(`version: ${val(d.version)}`);
  out.push(`maxTokens: ${d.maxTokens}`);
  out.push(`diff-блоки (${d.blocks.length}):`);
  if (d.blocks.length === 0) out.push(`  ${DASH}`);
  d.blocks.forEach((b, i) => {
    out.push(`  ── блок ${i + 1} ──`);
    out.push(`  SEARCH:`);
    out.push(indent(b.search || DASH, "    "));
    out.push(`  REPLACE:`);
    out.push(indent(b.replace || DASH, "    "));
  });
  return out.join("\n");
}

function formatDrafts(d: DraftsData): string {
  const out: string[] = [];
  out.push(`легенда:`);
  const legend = Object.entries(d.legend);
  if (legend.length === 0) out.push(`  ${DASH}`);
  for (const [pillar, angles] of legend) {
    out.push(`  ${pillar}: ${angles.join(", ") || DASH}`);
  }

  out.push(`драфты (${d.drafts.length}):`);
  if (d.drafts.length === 0) out.push(`  ${DASH}`);
  d.drafts.forEach((dr, i) => {
    out.push(`  ── драфт ${dr.label} (${i + 1}/${d.drafts.length}) ──`);
    out.push(`  angleId: ${val(dr.angleId)}`);
    out.push(`  pillars: ${dr.pillars.join(", ") || DASH}`);
    out.push(`  temperature: ${dr.temperature}`);
    out.push(`  model: ${val(dr.model)}`);
    out.push(`  fallback: ${dr.fallback}`);
    out.push(`  instruction:`);
    out.push(indent(dr.instruction || DASH, "    "));
    out.push(`  text:`);
    out.push(indent(dr.text || DASH, "    "));
  });
  return out.join("\n");
}

function formatJudge(d: JudgeData): string {
  const out: string[] = [];
  out.push(`winnerLabel: ${val(d.winnerLabel)}`);
  out.push(`promptFileVersion: ${val(d.promptFileVersion)}`);
  out.push(`шаги (${d.steps.length}):`);
  if (d.steps.length === 0) out.push(`  ${DASH}`);
  d.steps.forEach((s, i) => {
    out.push(`  ── шаг ${s.step} (${i + 1}/${d.steps.length}) ──`);
    out.push(`  left: ${val(s.leftLabel)} · right: ${val(s.rightLabel)} · winner: ${val(s.winnerLabel)}`);
    out.push(`  cost: ${costText(s.cost)}`);
    out.push(`  justification:`);
    out.push(indent(s.justification || DASH, "    "));
  });
  return out.join("\n");
}

function formatTitle(d: TitleData): string {
  const out: string[] = [];
  out.push(`title: ${val(d.title)}`);
  out.push(`model: ${val(d.model)}`);
  out.push(`files (${d.files.length}):`);
  if (d.files.length === 0) out.push(`  ${DASH}`);
  d.files.forEach((f, i) => out.push(`  ${i + 1}. ${f.name} · version=${f.version}`));
  return out.join("\n");
}

function formatFinal(d: FinalData): string {
  return [
    `status: ${d.status}`,
    `title: ${val(d.title)}`,
    `model: ${val(d.model)}`,
    `fallback: ${d.fallback}`,
    `body (${d.body.length} симв.):`,
    d.body || DASH,
  ].join("\n");
}

function formatPassport(p: PassportView): string {
  const out: string[] = [];
  const m = p.metrics;
  out.push(`summary: ${val(p.summary)}`);

  out.push(`metrics:`);
  out.push(`  textLen: ${m.textLen}`);
  out.push(`  paragraphCount: ${m.paragraphCount}`);
  out.push(`  avgSentenceWords: ${m.avgSentenceWords}`);
  out.push(`  longSentenceShare: ${m.longSentenceShare}`);
  out.push(`  dashDensity: ${m.dashDensity}`);
  out.push(`  antiCount: ${m.antiCount}`);
  out.push(`  bioCount: ${m.bioCount}`);
  out.push(`  emotionalCount: ${m.emotionalCount}`);
  out.push(`  fearClosedCount: ${m.fearClosedCount}`);
  out.push(`  fearClosed: ${m.fearClosed.join(", ") || DASH}`);
  out.push(
    `  paragraphs (${m.paragraphs.length}): ${m.paragraphs.map((x) => x.chars).join(", ") || DASH}`,
  );

  out.push(`абзацы (${p.paragraphs.length}):`);
  if (p.paragraphs.length === 0) out.push(`  ${DASH}`);
  p.paragraphs.forEach((x) => {
    out.push(
      `  index=${x.index} · function=${val(x.function)} · chars=${x.chars} · linkToNeighbor=${val(x.linkToNeighbor)}`,
    );
  });

  out.push(`утверждения (${p.claims.length}):`);
  if (p.claims.length === 0) out.push(`  ${DASH}`);
  p.claims.forEach((c) => {
    out.push(`  ${c.id} · type=${c.type} · paragraphIndex=${c.paragraphIndex}`);
    out.push(`    text: ${val(c.text)}`);
    out.push(`    quote: «${c.quote}»`);
  });

  out.push(`числа, даты, имена (${p.numbers.length}):`);
  if (p.numbers.length === 0) out.push(`  ${DASH}`);
  p.numbers.forEach((n) => {
    out.push(`  kind=${n.kind} · value=${n.value} · paragraphIndex=${n.paragraphIndex} · quote=«${n.quote}»`);
  });

  out.push(`время и причинность (${p.timeline.length}):`);
  if (p.timeline.length === 0) out.push(`  ${DASH}`);
  p.timeline.forEach((t) => {
    out.push(`  kind=${t.kind} · paragraphIndex=${t.paragraphIndex} · quotes=${t.quotes.map((q) => `«${q}»`).join(" → ") || DASH}`);
  });

  out.push(`повторы (${p.repetitions.length}):`);
  if (p.repetitions.length === 0) out.push(`  ${DASH}`);
  p.repetitions.forEach((r) => {
    out.push(
      `  kind=${r.kind} · paragraphIndexes=${r.paragraphIndexes.join(", ") || DASH} · quotes=${r.quotes.map((q) => `«${q}»`).join(" · ") || DASH}`,
    );
  });

  out.push(`переходы:`);
  out.push(`  openings (${p.transitions.openings.length}):`);
  if (p.transitions.openings.length === 0) out.push(`    ${DASH}`);
  p.transitions.openings.forEach((q, i) => out.push(`    ${i + 1}. «${q}»`));
  out.push(`  finale (${p.transitions.finale.length}):`);
  if (p.transitions.finale.length === 0) out.push(`    ${DASH}`);
  p.transitions.finale.forEach((q, i) => out.push(`    ${i + 1}. «${q}»`));

  out.push(`наблюдения голоса (${p.voiceObservations.length}):`);
  if (p.voiceObservations.length === 0) out.push(`  ${DASH}`);
  p.voiceObservations.forEach((v) => {
    out.push(`  tag=${v.tag} · paragraphIndex=${v.paragraphIndex} · quote=«${v.quote}»`);
  });

  out.push(`подозрительные места (${p.suspicious.length}):`);
  if (p.suspicious.length === 0) out.push(`  ${DASH}`);
  p.suspicious.forEach((s) => {
    out.push(`  paragraphIndex=${s.paragraphIndex} · quote=«${s.quote}»`);
    out.push(`    reason: ${val(s.reason)}`);
  });

  if (p.title) {
    out.push(`заголовок:`);
    out.push(`  quote: «${p.title.quote}»`);
    out.push(`  observations (${p.title.observations.length}):`);
    if (p.title.observations.length === 0) out.push(`    ${DASH}`);
    p.title.observations.forEach((o, i) => out.push(`    ${i + 1}. ${o}`));
  } else {
    out.push(`заголовок: ${DASH}`);
  }

  return out.join("\n");
}

function formatChecker(c: CheckerConclusionView): string {
  const out: string[] = [];
  out.push(`checkerId: ${c.checkerId}`);
  out.push(`round: ${c.round}`);
  out.push(`score: ${c.score == null ? DASH : c.score}`);
  out.push(`model: ${val(c.model)}`);
  out.push(`cost: ${costText(c.cost)}`);
  out.push(`attempts: ${c.attempts == null ? DASH : c.attempts}`);
  out.push(`droppedQuotes: ${c.droppedQuotes == null ? DASH : c.droppedQuotes}`);
  out.push(`promptVersion: ${val(c.promptVersion)}`);
  out.push(`basePromptVersion: ${val(c.basePromptVersion)}`);
  out.push(`error: ${val(c.error)}`);
  out.push(`metrics: ${c.metrics && Object.keys(c.metrics).length > 0 ? json(c.metrics) : DASH}`);

  out.push(`issues (${c.issues.length}):`);
  if (c.issues.length === 0) out.push(`  ${DASH}`);
  c.issues.forEach((issue, i) => {
    out.push(`  ── находка ${i + 1} ──`);
    out.push(`  severity: ${issue.severity}`);
    out.push(`  paragraph: ${val(issue.paragraph)}`);
    out.push(`  claimId: ${val(issue.claimId)}`);
    out.push(`  agreedByBoth: ${issue.agreedByBoth == null ? DASH : issue.agreedByBoth}`);
    out.push(`  quote: «${issue.quote}»`);
    out.push(`  reason: ${issue.reason}`);
  });
  return out.join("\n");
}

function formatSummary(s: ValidationSummaryView): string {
  const out: string[] = [];
  out.push(`round: ${s.round}`);
  out.push(`inputCount: ${s.inputCount}`);
  out.push(`degraded: ${s.degraded}`);
  out.push(`error: ${val(s.error)}`);
  out.push(`model: ${val(s.model)}`);
  out.push(`cost: ${costText(s.cost)}`);
  out.push(`promptVersion: ${val(s.promptVersion)}`);
  out.push(`attempts: ${s.attempts}`);

  out.push(`issues (${s.issues.length}):`);
  if (s.issues.length === 0) out.push(`  ${DASH}`);
  s.issues.forEach((issue, i) => {
    out.push(`  ── замечание ${i + 1} ──`);
    out.push(`  severity: ${issue.severity}`);
    out.push(`  paragraph: ${val(issue.paragraph)}`);
    out.push(`  claimId: ${val(issue.claimId)}`);
    out.push(`  checkers: ${issue.checkers.join(", ") || DASH}`);
    out.push(`  sourceIds: ${issue.sourceIds.join(", ") || DASH}`);
    out.push(`  quote: «${issue.quote}»`);
    out.push(`  reason: ${issue.reason}`);
  });

  out.push(`dropped (${s.dropped.length}):`);
  if (s.dropped.length === 0) out.push(`  ${DASH}`);
  s.dropped.forEach((item, i) => {
    out.push(`  ── отсеяно ${i + 1} ──`);
    out.push(`  sourceId: ${val(item.sourceId)}`);
    out.push(`  checkerId: ${val(item.checkerId)}`);
    out.push(`  quote: «${item.quote}»`);
    out.push(`  reason: ${item.reason}`);
  });
  return out.join("\n");
}

function formatValidation(d: ValidationData): string {
  const out: string[] = [];
  out.push(`model: ${val(d.model)}`);
  out.push(`cost: ${costText(d.cost)}`);
  out.push(`hasPassport: ${d.hasPassport}`);
  out.push(`error: ${val(d.error)}`);
  out.push(`verdict: ${val(d.verdict)}`);
  out.push(`promptVersion: ${val(d.promptVersion)}`);
  out.push(`round: ${d.round == null ? DASH : d.round}`);
  out.push(`fetchState: ${d.fetchState}`);
  out.push(`fetchError: ${val(d.fetchError)}`);

  out.push(`\n── Паспорт аналитика ──`);
  out.push(d.passport ? formatPassport(d.passport) : DASH);

  out.push(`\n── Заключения чекеров (${d.checks.length}) ──`);
  if (d.checks.length === 0) out.push(DASH);
  d.checks.forEach((c, i) => {
    out.push(`── чекер ${i + 1}/${d.checks.length}: ${c.checkerId} ──`);
    out.push(formatChecker(c));
  });

  out.push(`\n── Сводка синтезатора ──`);
  out.push(d.summary ? formatSummary(d.summary) : DASH);

  out.push(`\n── Подэтапы (${VALIDATION_STEP_ORDER.length}) ──`);
  for (const step of VALIDATION_STEP_ORDER) {
    const sub = d.subSteps?.[step];
    if (!sub) {
      out.push(`── ${step} · ${VALIDATION_STEP_LABELS[step]} ──`);
      out.push(`  ${DASH}`);
      continue;
    }
    out.push(`── ${step} · ${VALIDATION_STEP_LABELS[step]} ──`);
    out.push(`  status: ${sub.status}`);
    out.push(`  model: ${val(sub.model)}`);
    out.push(`  cost: ${costText(sub.cost)}`);
    out.push(`  promptVersion: ${val(sub.promptVersion)}`);
    out.push(`  error: ${val(sub.error)}`);

    // Данные подэтапа, которых нет в верхнеуровневых секциях (живая лента до
    // подгрузки из БД или легаси-снапшоты), — тоже в файл.
    if (sub.passport && !d.passport) {
      out.push(`  passport (из подэтапа):`);
      out.push(indent(formatPassport(sub.passport), "    "));
    }
    if (
      sub.check &&
      !d.checks.some((c) => c.checkerId === sub.check!.checkerId && c.round === sub.check!.round)
    ) {
      out.push(`  check (из подэтапа):`);
      out.push(indent(formatChecker(sub.check), "    "));
    }
    if (sub.summary && !d.summary) {
      out.push(`  summary (из подэтапа):`);
      out.push(indent(formatSummary(sub.summary), "    "));
    }
  }

  return out.join("\n");
}

function formatStepBody(run: RunState, stepId: StepId, extras?: RunDumpExtras): string {
  switch (stepId) {
    case "bundle":
      return run.steps.bundle ? formatBundle(run.steps.bundle) : NO_DATA;
    case "eval":
      return run.steps.eval ? formatEval(run.steps.eval) : NO_DATA;
    case "assembled":
      return run.steps.assembled ? formatAssembled(run.steps.assembled) : NO_DATA;
    case "cleaned": {
      const parts: string[] = [run.steps.cleaned ? formatCleaned(run.steps.cleaned) : NO_DATA];
      if (extras?.promptDraft != null || extras?.prompt != null) {
        parts.push(`\n── Промпты из БД (compare) ──`);
        parts.push(`G1 · собранный промпт (${extras.promptDraft?.length ?? 0} симв.):`);
        parts.push(extras.promptDraft || DASH);
        parts.push(`G2 · очищенный промпт (${extras.prompt?.length ?? 0} симв.):`);
        parts.push(extras.prompt || DASH);
      }
      return parts.join("\n");
    }
    case "drafts":
      return run.steps.drafts ? formatDrafts(run.steps.drafts) : NO_DATA;
    case "judge":
      return run.steps.judge ? formatJudge(run.steps.judge) : NO_DATA;
    case "title":
      return run.steps.title ? formatTitle(run.steps.title) : NO_DATA;
    case "validation":
      return run.steps.validation ? formatValidation(run.steps.validation) : NO_DATA;
    case "final":
      return run.steps.final ? formatFinal(run.steps.final) : NO_DATA;
    default:
      return NO_DATA;
  }
}

function stepCost(run: RunState, stepId: StepId): number | undefined {
  return run.costs?.[stepId as keyof RunState["costs"]];
}

// Полный дамп карточки прогона: шапка, все шаги по порядку и сырой JSON.
export function formatRunDump(run: RunState, extras?: RunDumpExtras): string {
  const out: string[] = [];
  out.push(`ПРОГОН ${run.runId}`);
  out.push(`статус: ${run.status}`);
  out.push(`режим: ${run.mode}`);
  out.push(`пиллар: ${run.pillar}`);
  out.push(`якорь: ${val(run.anchorId)}`);
  if (extras?.anchor) {
    out.push(
      `якорь (БД): ${extras.anchor.id} · type=${extras.anchor.type} · topic=${val(extras.anchor.topic)}`,
    );
  }
  if (extras?.createdAt) out.push(`создан: ${extras.createdAt}`);
  if (extras?.dbStatus) out.push(`статус в БД: ${extras.dbStatus}`);
  if (extras?.postStatus) out.push(`статус поста в БД: ${extras.postStatus}`);
  if (extras?.topic !== undefined) out.push(`тема: ${val(extras.topic)}`);
  if (extras?.format !== undefined) out.push(`формат: ${val(extras.format)}`);
  out.push(`ошибка: ${val(run.error)}`);
  out.push(`стоимость: ${formatCost(sumStepCosts(run.costs))}`);

  out.push(`стоимость по шагам:`);
  for (const stepId of STEP_ORDER) {
    out.push(`  ${stepId}: ${costText(stepCost(run, stepId))}`);
  }
  out.push(`статусы шагов:`);
  for (const stepId of STEP_ORDER) {
    out.push(`  ${stepId}: ${run.stepStatus[stepId] ?? DASH}`);
  }

  STEP_ORDER.forEach((stepId, index) => {
    out.push(`\n════════════════════════════════════════`);
    out.push(
      `ШАГ ${index + 1}/${STEP_ORDER.length} · ${STEP_LABELS[stepId]} [${stepId}] · статус: ${run.stepStatus[stepId] ?? DASH} · цена: ${costText(stepCost(run, stepId))}`,
    );
    out.push(`════════════════════════════════════════`);
    out.push(formatStepBody(run, stepId, extras));
  });

  out.push(`\n════════════════════════════════════════`);
  out.push(`СЫРЫЕ ДАННЫЕ (JSON)`);
  out.push(`════════════════════════════════════════`);
  out.push(json(extras ? { ...run, ...extras } : run));

  return out.join("\n");
}

// Дамп одного шага: шапка шага, его данные и сырой JSON шага.
export function formatStepDump(run: RunState, stepId: StepId, extras?: RunDumpExtras): string {
  const out: string[] = [];
  out.push(`ПРОГОН ${run.runId} · ШАГ ${stepId} · ${STEP_LABELS[stepId]}`);
  out.push(`статус: ${run.stepStatus[stepId] ?? DASH} · цена: ${costText(stepCost(run, stepId))}`);
  out.push(`пиллар: ${run.pillar} · режим: ${run.mode} · якорь: ${val(run.anchorId)}`);
  out.push(`\n${formatStepBody(run, stepId, extras)}`);
  out.push(`\n── СЫРЫЕ ДАННЫЕ ШАГА (JSON) ──`);
  const raw =
    stepId === "cleaned" && extras
      ? {
          cleaned: run.steps.cleaned ?? null,
          promptDraft: extras.promptDraft ?? null,
          prompt: extras.prompt ?? null,
        }
      : (run.steps[stepId] ?? null);
  out.push(json(raw));
  return out.join("\n");
}

// Текст дампа кладём в DOM как JSON-строку: "<" экранируем в \u003c, чтобы
// последовательность "</script>" внутри данных не разорвала разметку снапшота.
export function encodeDumpText(text: string): string {
  return JSON.stringify(text).replace(/</g, "\\u003c");
}

export function decodeDumpText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "string" ? parsed : null;
  } catch {
    return null;
  }
}
