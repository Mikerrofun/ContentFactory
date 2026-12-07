// Блок 5: Drafts (G3 ×3). 3 карточки: angleId + 2 пиллара + instruction + t + модель/fallback. Легенда.
import type { DraftsData } from "../../model/types";
import { Badge } from "../common/Badge";
import { Legend } from "../common/Legend";

export function DraftsBlock({ data }: { data: DraftsData }) {
  return (
    <div className="space-y-3 py-3">
      <Legend legend={data.legend} />
      <div className="grid grid-cols-1 gap-3 px-4 lg:grid-cols-3">
        {data.drafts.map((d) => (
          <div key={d.label} className="flex flex-col rounded-lg border border-slate-800 bg-slate-950/40">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-3 py-2">
              <Badge tone="blue">draft {d.label}</Badge>
              <span className="text-[11px] text-slate-500">t={d.temperature}</span>
            </div>
            <div className="flex flex-wrap gap-1 px-3 py-2">
              <Badge tone="violet">угол {d.angleId}</Badge>
              {d.pillars.map((p) => (
                <Badge key={p} tone="neutral">
                  {p}
                </Badge>
              ))}
            </div>
            <div className="px-3 pb-2 text-[11px] text-slate-500">
              {d.model}
              {d.fallback ? " (fallback)" : ""}
            </div>
            <details className="px-3 pb-2">
              <summary className="cursor-pointer text-[11px] text-slate-600 hover:text-slate-400">instruction</summary>
              <div className="mt-1 text-[11px] text-slate-400">{d.instruction}</div>
            </details>
            <pre className="max-h-72 flex-1 overflow-auto whitespace-pre-wrap break-words border-t border-slate-800 px-3 py-2 font-mono text-[11px] text-slate-300">
              {d.text}
            </pre>
          </div>
        ))}
      </div>
    </div>
  );
}