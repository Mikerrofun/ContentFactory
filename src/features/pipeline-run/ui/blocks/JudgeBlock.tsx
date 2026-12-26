// Блок 6: Judge (G4/G5). Разделён на 2 сравнения. Метки — только «draft N».
// Победитель зелёный, проигравший красный. Justification: краткий summary (микро-модель) + чистимый полный текст.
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

function StepCard({ data, index }: { data: JudgeStepView; index: number }) {
  const [summary, setSummary] = useState<string>("");
  const full = clean(data.justification);

  useEffect(() => {
    let alive = true;
    summarize(full).then((s) => {
      if (alive) setSummary(s);
    });
    return () => {
      alive = false;
    };
  }, [full]);

  return (
    <div className="rounded-xl border border-line bg-surface p-3 shadow-sm">
      <div className="mb-2 flex items-center gap-2">
        <Badge tone="blue">сравнение {index}</Badge>
        <span className="text-[11px] text-ink-3">шаг {data.step}</span>
      </div>

      <div className="flex items-stretch gap-2">
        <Side label={data.leftLabel} winner={data.winnerLabel === data.leftLabel} />
        <Side label={data.rightLabel} winner={data.winnerLabel === data.rightLabel} />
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

export function JudgeBlock({ data }: { data: JudgeData }) {
  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center gap-1.5 px-4">
        <Badge tone="neutral">судья слепой (t/угол не видит)</Badge>
        <Badge tone="violet">правила v{data.promptFileVersion}</Badge>
        {data.winnerAngleId ? <Badge tone="green">угол победителя: {data.winnerAngleId}</Badge> : null}
      </div>

      {data.winnerInstruction ? (
        <div className="mx-4 rounded-lg border border-line bg-primary-softer/60 px-3 py-2 text-[11px] leading-relaxed text-ink-2">
          <span className="font-semibold text-ink">Инструкция победителя: </span>
          {data.winnerInstruction}
        </div>
      ) : null}

      <div className="space-y-3 px-4">
        {data.steps.map((s, i) => (
          <StepCard key={s.step} data={s} index={i + 1} />
        ))}
      </div>
    </div>
  );
}
