// Блок 6: Judge (G4/G5). Разделён на 2 сравнения. Метки — только «draft N».
// Победитель зелёный, проигравший красный. Justification: краткий summary (микро-модель) + чистимый полный текст.
"use client";
import { useEffect, useState } from "react";
import type { JudgeData, JudgeStepView } from "../../model/types";
import { summarize } from "../../api/summarize";
import { Badge } from "../common/Badge";

// Убираем лишние переносы/пробелы — стена текста → читаемый абзац.
function clean(text: string): string {
  return text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function Side({ label, winner }: { label: string; winner: boolean }) {
  return (
    <div
      className={
        winner
          ? "flex-1 rounded-lg border border-emerald-700 bg-emerald-950/40 px-3 py-3 text-center"
          : "flex-1 rounded-lg border border-red-800 bg-red-950/30 px-3 py-3 text-center opacity-80"
      }
    >
      <div className={winner ? "text-base font-semibold text-emerald-300" : "text-base font-semibold text-red-300"}>
        draft {label}
      </div>
      <div className="text-[10px] uppercase tracking-wide text-slate-500">{winner ? "победитель" : "проигравший"}</div>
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
    <div className="rounded-lg border border-slate-800 p-3">
      <div className="mb-2 flex items-center gap-2">
        <Badge tone="blue">сравнение {index}</Badge>
        <span className="text-[11px] text-slate-600">шаг {data.step}</span>
      </div>

      <div className="flex items-stretch gap-2">
        <Side label={data.leftLabel} winner={data.winnerLabel === data.leftLabel} />
        <Side label={data.rightLabel} winner={data.winnerLabel === data.rightLabel} />
      </div>

      {summary ? (
        <div className="mt-2 rounded-md border border-slate-800 bg-slate-950/50 p-2 text-xs text-slate-200">{summary}</div>
      ) : null}

      <details className="mt-2">
        <summary className="cursor-pointer text-[11px] text-slate-600 hover:text-slate-400">полное объяснение</summary>
        <div className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-slate-950/50 p-2 text-[11px] text-slate-400">
          {full}
        </div>
      </details>
    </div>
  );
}

export function JudgeBlock({ data }: { data: JudgeData }) {
  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center gap-2 px-4">
        <Badge tone="neutral">судья слепой (t/угол не видит)</Badge>
        <Badge tone="violet">правила v{data.promptFileVersion}</Badge>
      </div>

      <div className="space-y-3 px-4">
        {data.steps.map((s, i) => (
          <StepCard key={s.step} data={s} index={i + 1} />
        ))}
      </div>
    </div>
  );
}