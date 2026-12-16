"use client";

// Живая лента подэтапов Validation: аналитик и пять чекеров.
// Каждый завершённый подэтап раскрывается сразу (<details>), не дожидаясь остальных;
// активный подсвечен и показывает бегущую полоску. Строки — нативные <details>,
// поэтому лента остаётся рабочей в статичном HTML-снапшоте.
import { motion } from "motion/react";
import { Check, ChevronRight, X } from "lucide-react";
import type {
  ValidationFetchState,
  ValidationStepId,
  ValidationStepStatus,
  ValidationSubStepView,
  ValidationSummaryView,
} from "../../model/types";
import { formatCost, VALIDATION_STEP_LABELS, VALIDATION_STEP_ORDER } from "../../config";
import { Badge } from "../common/Badge";
import { cn } from "@/shared/lib/utils";
import { PassportBody } from "./PassportBody";
import { CheckerDetails, computeSingleCheckerVerdict, VERDICT_TONE } from "./ValidationChecksBlock";

const STATUS_TEXT: Record<ValidationStepStatus, string> = {
  pending: "ожидание",
  active: "выполняется",
  done: "готово",
  error: "ошибка",
};

function StepIcon({ status }: { status: ValidationStepStatus }) {
  if (status === "done") {
    return (
      <motion.span
        initial={{ scale: 0.4, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 420, damping: 22 }}
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-success-soft text-success"
        aria-hidden="true"
      >
        <Check size={12} strokeWidth={2.6} />
      </motion.span>
    );
  }
  if (status === "error") {
    return (
      <motion.span
        initial={{ scale: 0.4, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 420, damping: 22 }}
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-error-soft text-error"
        aria-hidden="true"
      >
        <X size={12} strokeWidth={2.6} />
      </motion.span>
    );
  }
  if (status === "active") {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center" aria-hidden="true">
        <span className="h-2.5 w-2.5 rounded-full bg-primary animate-pulse-dot" />
      </span>
    );
  }
  return (
    <span className="flex h-5 w-5 shrink-0 items-center justify-center" aria-hidden="true">
      <span className="h-2 w-2 rounded-full border border-line-strong bg-surface" />
    </span>
  );
}

const SUMMARY_SEVERITY_TONE = {
  high: "red",
  medium: "amber",
  low: "green",
} as const;

export function SummaryDetails({ summary }: { summary: ValidationSummaryView }) {
  const issues = summary.issues ?? [];
  const dropped = summary.dropped ?? [];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {summary.degraded ? <Badge tone="amber">degraded (fallback)</Badge> : <Badge tone="green">сводка готова</Badge>}
        <span className="break-all text-[11px] leading-relaxed text-ink-3">
          модель: {summary.model ?? "не указана"}
        </span>
      </div>

      {summary.error ? (
        <div className="rounded-lg border border-warning/40 bg-warning-soft/50 px-2.5 py-1.5 text-xs text-ink-2">
          {summary.error}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1.5">
        {[
          `входных: ${summary.inputCount}`,
          `итоговых: ${issues.length}`,
          `отсеяно: ${dropped.length}`,
          `попыток: ${summary.attempts}`,
          `round ${summary.round}`,
          ...(summary.promptVersion ? [`промпт v${summary.promptVersion}`] : []),
        ].map((item) => (
          <span
            key={item}
            className="rounded-md bg-surface-2 px-2 py-1 text-[11px] tabular-nums text-ink-2"
          >
            {item}
          </span>
        ))}
      </div>

      {issues.length === 0 ? (
        <div className="px-1 text-xs text-ink-3">замечаний нет</div>
      ) : (
        issues.map((issue, idx) => (
          <article
            key={`${issue.paragraph}-${idx}`}
            className="rounded-xl border border-line bg-surface-2/40 p-3"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={SUMMARY_SEVERITY_TONE[issue.severity]} className="uppercase">
                {issue.severity}
              </Badge>
              {issue.paragraph ? <Badge tone="neutral">{issue.paragraph}</Badge> : null}
              {issue.claimId ? <Badge tone="neutral">{issue.claimId}</Badge> : null}
              {issue.checkers.map((checker) => (
                <Badge key={checker} tone="blue">
                  {checker}
                </Badge>
              ))}
              {issue.sourceIds.length > 0 ? (
                <span className="text-[10px] tabular-nums text-ink-3">
                  [{issue.sourceIds.join(", ")}]
                </span>
              ) : null}
            </div>
            <blockquote className="mt-2 min-w-0 break-words border-l-2 border-primary/40 pl-3 font-display text-sm italic leading-relaxed text-ink">
              «{issue.quote}»
            </blockquote>
            <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-ink-2">
              {issue.reason}
            </p>
          </article>
        ))
      )}

      {dropped.length > 0 ? (
        <details className="rounded-lg border border-line/80 bg-surface-2/30 px-3 py-2">
          <summary className="cursor-pointer text-[11px] font-medium text-ink-3 hover:text-ink-2">
            Отсеянные замечания ({dropped.length})
          </summary>
          <div className="mt-2 space-y-2">
            {dropped.map((item, idx) => (
              <div key={`${item.sourceId}-${idx}`} className="border-t border-line/60 pt-2 text-xs text-ink-2 first:border-t-0 first:pt-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="neutral">{item.sourceId}</Badge>
                  {item.checkerId ? <Badge tone="blue">{item.checkerId}</Badge> : null}
                </div>
                {item.quote ? <div className="mt-1 italic text-ink-3">«{item.quote}»</div> : null}
                <div className="mt-1 text-ink-2">{item.reason}</div>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

function SubStepBody({
  sub,
  fetchState,
  fetchError,
}: {
  sub: ValidationSubStepView;
  fetchState: ValidationFetchState;
  fetchError: string | null;
}) {
  if (sub.status === "error") {
    return (
      <div className="space-y-1.5">
        <Badge tone="red">ошибка подэтапа</Badge>
        <div className="break-words text-xs leading-relaxed text-ink-2">
          {sub.error ?? "причина не указана"}
        </div>
      </div>
    );
  }
  if (sub.step === "analyst") {
    if (sub.passport) return <PassportBody passport={sub.passport} />;
    if (fetchState === "loading") {
      return <div className="text-xs text-ink-3">загружаю полный паспорт из ValidationRun…</div>;
    }
    if (fetchState === "error") {
      return (
        <div className="text-xs text-ink-3">
          Паспорт не пришёл из БД{fetchError ? `: ${fetchError}` : ""}.
        </div>
      );
    }
    return <div className="text-xs text-ink-3">паспорт не создан</div>;
  }
  if (sub.step === "synthesizer") {
    if (sub.summary) return <SummaryDetails summary={sub.summary} />;
    return <div className="text-xs text-ink-3">сводка не пришла</div>;
  }
  if (sub.check) return <CheckerDetails check={sub.check} />;
  return <div className="text-xs text-ink-3">заключение не пришло</div>;
}

function SubStepRow({
  sub,
  index,
  fetchState,
  fetchError,
}: {
  sub: ValidationSubStepView;
  index: number;
  fetchState: ValidationFetchState;
  fetchError: string | null;
}) {
  const clickable = sub.status === "done" || sub.status === "error";
  const score = sub.check?.score;
  const localVerdict = sub.check ? computeSingleCheckerVerdict(sub.check) : null;

  const header = (
    <span className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left">
      <span className="flex min-w-0 items-center gap-2.5">
        <StepIcon status={sub.status} />
        <span className="min-w-0">
          <span
            className={cn(
              "block truncate text-[13px] font-medium",
              sub.status === "pending" ? "text-ink-3" : "text-ink",
            )}
          >
            {VALIDATION_STEP_LABELS[sub.step]}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-medium uppercase tracking-[0.08em] text-ink-3">
            <span>{STATUS_TEXT[sub.status]}</span>
            {sub.model ? (
              <span className="normal-case tracking-normal">{sub.model}</span>
            ) : null}
          </span>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2.5">
        {sub.status === "done" && typeof score === "number" ? (
          <Badge tone="blue" className="text-[11px] font-semibold">
            score {score.toFixed(2)}
          </Badge>
        ) : null}
        {sub.status === "done" && localVerdict ? (
          <Badge tone={VERDICT_TONE[localVerdict]}>итог {localVerdict}</Badge>
        ) : null}
        {sub.status === "done" && sub.step === "analyst" && sub.passport ? (
          <Badge tone="green">паспорт</Badge>
        ) : null}
        {sub.status === "done" && sub.step === "synthesizer" && sub.summary ? (
          <>
            {sub.summary.degraded ? <Badge tone="amber">fallback</Badge> : null}
            <Badge tone={sub.summary.issues.length === 0 ? "green" : "blue"}>
              замечаний {sub.summary.issues.length}
            </Badge>
          </>
        ) : null}
        <span className="text-[11px] tabular-nums text-ink-2">{formatCost(sub.cost)}</span>
        {clickable ? (
          <ChevronRight
            size={14}
            strokeWidth={2}
            className="chev shrink-0 text-ink-3"
            aria-hidden="true"
          />
        ) : null}
      </span>
    </span>
  );

  const activeBar =
    sub.status === "active" ? (
      <div className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-primary/10" aria-hidden="true">
        <motion.div
          className="h-full w-1/3 bg-primary/70"
          animate={{ x: ["-120%", "320%"] }}
          transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
        />
      </div>
    ) : null;

  const rowClass = cn(
    "relative overflow-hidden rounded-xl border transition-colors duration-300",
    sub.status === "active" && "border-primary/45 bg-primary-softer/70 shadow-[0_0_0_3px_var(--ring)]",
    sub.status === "done" && "border-line bg-surface",
    sub.status === "error" && "border-error/35 bg-error-soft/40",
    sub.status === "pending" && "border-line/70 bg-surface-2/30",
  );

  return (
    <motion.li
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay: index * 0.04, ease: [0.22, 1, 0.36, 1] }}
      data-validation-step={sub.step}
      data-status={sub.status}
    >
      {clickable ? (
        <details className={cn("group", rowClass)}>
          <summary className="cursor-pointer transition-colors hover:bg-primary-softer/40">
            {header}
          </summary>
          <div className="border-t border-line/80 px-3 py-3 group-open:animate-reveal">
            <SubStepBody sub={sub} fetchState={fetchState} fetchError={fetchError} />
          </div>
          {activeBar}
        </details>
      ) : (
        <div className={rowClass}>
          {header}
          {activeBar}
        </div>
      )}
    </motion.li>
  );
}

export function ValidationSubSteps({
  subSteps,
  active,
  fetchState,
  fetchError,
}: {
  subSteps: Record<ValidationStepId, ValidationSubStepView>;
  active: boolean;
  fetchState: ValidationFetchState;
  fetchError: string | null;
}) {
  const total = VALIDATION_STEP_ORDER.length;
  const finished = VALIDATION_STEP_ORDER.filter((step) => {
    const status = subSteps[step]?.status;
    return status === "done" || status === "error";
  }).length;
  const progress = total > 0 ? finished / total : 0;

  return (
    <div className="space-y-2.5 px-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-ink-2">Подэтапы валидации</span>
          <span className="rounded-md bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-ink-3">
            {finished} / {total}
          </span>
        </div>
        {active ? (
          <span className="flex items-center gap-1.5 text-[11px] text-ink-3">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-primary animate-pulse-dot" />
            идёт проверка
          </span>
        ) : null}
      </div>

      <div className="h-1 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
        <motion.div
          className="h-full rounded-full bg-primary"
          initial={false}
          animate={{ width: `${Math.round(progress * 100)}%` }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        />
      </div>

      <ol className="space-y-1.5">
        {VALIDATION_STEP_ORDER.map((step, index) => {
          const sub = subSteps[step];
          if (!sub) return null;
          return (
            <SubStepRow
              key={step}
              sub={sub}
              index={index}
              fetchState={fetchState}
              fetchError={fetchError}
            />
          );
        })}
      </ol>

      {active && finished === 0 ? (
        <div className="text-[11px] text-ink-3">ожидаю события подэтапов от бэкенда…</div>
      ) : null}
    </div>
  );
}
