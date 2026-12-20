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
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4">
        <span className="text-xs font-medium text-ink-2">Заключение:</span>
        {SCALES.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className="text-[11px] text-ink-3">{s.label}</span>
            <Badge tone={scoreTone(data[s.key])}>{data[s.key] ?? "—"}</Badge>
          </span>
        ))}
        <Badge tone="blue" className="text-[12px] font-semibold">composite {data.composite ?? "—"}</Badge>
      </div>

      {data.error ? (
        <div className="px-4">
          <Badge tone="red">judge error: {data.error}</Badge>
        </div>
      ) : (
        <div className="px-4 text-[11px] text-ink-3">judgeModel: {data.judgeModel ?? "—"}</div>
      )}

      {data.reasoning ? (
        <div className="grid grid-cols-1 gap-2 px-4 @lg:grid-cols-2">
          {SCALES.map((s) => (
            <div key={s.key} className="rounded-xl border border-line bg-surface-2/40 p-2.5">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">{s.label}</span>
                <Badge tone={scoreTone(data[s.key])}>{data[s.key] ?? "—"}</Badge>
              </div>
              <div className="text-xs leading-relaxed text-ink-2">{data.reasoning?.[s.key] ?? "—"}</div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
