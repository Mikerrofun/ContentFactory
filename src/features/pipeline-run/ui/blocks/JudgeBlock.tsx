// Блок 6: Judge (G4/G5). Round-Robin (3 попарных сравнения) + опциональный шаг 4 (тай-брейк ×3).
// Метки — только «draft N». Победитель зелёный, проигравший красный. Justification: краткий summary + полный текст.
"use client";
import { useEffect, useState } from "react";
import { ChevronRight, Crown } from "lucide-react";
import type { JudgeData, JudgeStepView } from "../../model/types";
import { summarize } from "../../api/summarize";
import { Badge } from "../common/Badge";
import { cn } from "@/shared/lib/utils";

// Убираем лишние переносы/пробелы — стена текста → читаемый абзац.
function clean(text: string): string {
  return text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function Side({ label, winner }: { label: string; winner: boolean }) {
  return (
    <div
      className={cn(
        "flex-1 rounded-xl border px-3 py-3 text-center transition-all duration-300",
        winner
          ? "border-success/40 bg-success-soft shadow-sm"
          : "border-error/25 bg-error-soft/50 opacity-75",
      )}
    >
      <div
        className={cn(
          "flex items-center justify-center gap-1.5 text-base font-semibold",
          winner ? "text-success" : "text-error",
        )}
      >
        {winner ? <Crown size={15} strokeWidth={2} aria-hidden="true" /> : null}
        draft {label}
      </div>
      <div className="mt-0.5 text-[10px] font-medium uppercase tracking-[0.1em] text-ink-3">
        {winner ? "победитель" : "проигравший"}
      </div>
    </div>
  );
}

function StepCard({
  data,
  index,
  allLabels,
}: {
  data: JudgeStepView;
  index: number;
  allLabels: readonly string[];
}) {
  const [summary, setSummary] = useState<string>("");
  const full = clean(data.justification);
  const isTiebreaker = data.step === 4 || Boolean(data.thirdLabel);

  useEffect(() => {
    let alive = true;
    summarize(full).then((s) => {
      if (alive) setSummary(s);
    });
    return () => {
      alive = false;
    };
  }, [full]);

  // На шаге 4 сохраняем фактический порядок показа (left/right/thirdLabel); fallback — все метки прогона.
  const sides = isTiebreaker
    ? data.thirdLabel
      ? [data.leftLabel, data.rightLabel, data.thirdLabel]
      : allLabels
    : [data.leftLabel, data.rightLabel];

  return (
    <div className="rounded-xl border border-line bg-surface p-3 shadow-sm">
      <div className="mb-2 flex items-center gap-2">
        <Badge tone={isTiebreaker ? "violet" : "blue"}>
          {isTiebreaker ? "тай-брейк ×3" : `сравнение ${index}`}
        </Badge>
        <span className="text-[11px] text-ink-3">шаг {data.step}</span>
      </div>

      <div className="flex items-stretch gap-2">
        {sides.map((label) => (
          <Side key={label} label={label} winner={data.winnerLabel === label} />
        ))}
      </div>

      {summary ? (
        <div className="mt-2 rounded-lg border border-line bg-primary-softer/60 p-2.5 text-xs leading-relaxed text-ink">
          {summary}
        </div>
      ) : null}

      <details className="mt-2">
        <summary className="flex cursor-pointer items-center gap-1 text-[11px] font-medium text-ink-3 transition-colors hover:text-ink-2">
          <ChevronRight size={11} strokeWidth={2} className="chev" aria-hidden="true" />
          полное объяснение
        </summary>
        <div className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface-2/50 p-2.5 text-[11px] leading-relaxed text-ink-2">
          {full}
        </div>
      </details>
    </div>
  );
}

function formatPairwiseTally(steps: readonly JudgeStepView[]): string | null {
  const pairwise = steps.filter((s) => s.step <= 3);
  if (pairwise.length === 0) return null;
  const counts = new Map<string, number>();
  for (const s of pairwise) {
    if (!counts.has(s.leftLabel)) counts.set(s.leftLabel, 0);
    if (!counts.has(s.rightLabel)) counts.set(s.rightLabel, 0);
    counts.set(s.winnerLabel, (counts.get(s.winnerLabel) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([label, wins]) => `draft ${label}: ${wins}`)
    .join(" · ");
}

function deriveAllLabels(steps: readonly JudgeStepView[]): string[] {
  const labels = new Set<string>();
  for (const s of steps) {
    labels.add(s.leftLabel);
    labels.add(s.rightLabel);
    labels.add(s.winnerLabel);
  }
  const sorted = [...labels].sort((a, b) => a.localeCompare(b));
  return sorted.length > 0 ? sorted : ["1", "2", "3"];
}

export function JudgeBlock({ data }: { data: JudgeData }) {
  const sortedSteps = [...data.steps].sort((a, b) => a.step - b.step);
  const tally = formatPairwiseTally(sortedSteps);
  const allLabels = deriveAllLabels(sortedSteps);

  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center gap-1.5 px-4">
        <Badge tone="neutral">судья слепой (t/угол не видит)</Badge>
        <Badge tone="violet">правила v{data.promptFileVersion}</Badge>
        {tally ? <Badge tone="blue">{tally}</Badge> : null}
        {data.winnerAngleId ? <Badge tone="green">угол победителя: {data.winnerAngleId}</Badge> : null}
      </div>

      {data.winnerInstruction ? (
        <div className="mx-4 rounded-lg border border-line bg-primary-softer/60 px-3 py-2 text-[11px] leading-relaxed text-ink-2">
          <span className="font-semibold text-ink">Инструкция победителя: </span>
          {data.winnerInstruction}
        </div>
      ) : null}

      <div className="space-y-3 px-4">
        {sortedSteps.map((s, i) => (
          <StepCard key={s.step} data={s} index={i + 1} allLabels={allLabels} />
        ))}
      </div>
    </div>
  );
}
