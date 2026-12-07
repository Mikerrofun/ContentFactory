// Блок 2: Eval (evalKit). 4 оценки 0–3 (бейджи) + composite + reasoning по каждой + judgeModel + cost.
import type { EvalData } from "../../model/types";
import { Badge } from "../common/Badge";

const SCALES: Array<{ key: "coherence" | "coverage" | "legibility" | "noise"; label: string }> = [
  { key: "coherence", label: "coherence" },
  { key: "coverage", label: "coverage" },
  { key: "legibility", label: "legibility" },
  { key: "noise", label: "noise" },
];

function scoreTone(v: number | null): "green" | "amber" | "red" | "neutral" {
  if (v == null) return "neutral";
  if (v >= 2) return "green";
  if (v >= 1) return "amber";
  return "red";
}

export function EvalBlock({ data }: { data: EvalData }) {
  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center gap-2 px-4">
        <span className="text-xs text-slate-500">Заключение:</span>
        {SCALES.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1">
            <span className="text-[11px] text-slate-500">{s.label}</span>
            <Badge tone={scoreTone(data[s.key])}>{data[s.key] ?? "—"}</Badge>
          </span>
        ))}
        <Badge tone="blue">composite {data.composite ?? "—"}</Badge>
      </div>

      {data.error ? (
        <div className="px-4">
          <Badge tone="red">judge error: {data.error}</Badge>
        </div>
      ) : (
        <div className="px-4 text-[11px] text-slate-600">judgeModel: {data.judgeModel ?? "—"}</div>
      )}

      {data.reasoning ? (
        <div className="space-y-2 px-4">
          {SCALES.map((s) => (
            <div key={s.key} className="rounded-lg border border-slate-800 p-2">
              <div className="mb-0.5 text-[11px] font-medium text-slate-400">{s.label}</div>
              <div className="text-xs text-slate-300">{data.reasoning?.[s.key] ?? "—"}</div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}