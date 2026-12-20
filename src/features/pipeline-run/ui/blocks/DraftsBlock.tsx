// Блок 5: Drafts (G3 ×3). 3 карточки: angleId + 2 пиллара + instruction + t + модель/fallback. Легенда.
import { ChevronRight } from "lucide-react";
import type { DraftsData } from "../../model/types";
import { Badge } from "../common/Badge";
import { Legend } from "../common/Legend";

export function DraftsBlock({ data }: { data: DraftsData }) {
  return (
    <div className="space-y-3 py-3">
      <Legend legend={data.legend} />
      <div className="grid grid-cols-1 gap-3 px-4 @xl:grid-cols-2 @3xl:grid-cols-3">
        {data.drafts.map((d) => (
          <div
            key={d.label}
            className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-sm transition-shadow duration-200 hover:shadow-md"
          >
            <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-2/50 px-3 py-2">
              <Badge tone="blue">draft {d.label}</Badge>
              <span className="text-[11px] tabular-nums text-ink-3">t={d.temperature}</span>
            </div>
            <div className="flex flex-wrap gap-1 px-3 pt-2">
              <Badge tone="violet">угол {d.angleId}</Badge>
              {d.pillars.map((p) => (
                <Badge key={p} tone="neutral">
                  {p}
                </Badge>
              ))}
            </div>
            <div className="px-3 pt-1.5 text-[11px] text-ink-3">
              {d.model}
              {d.fallback ? " (fallback)" : ""}
            </div>
            <details className="px-3 pt-1.5">
              <summary className="flex cursor-pointer items-center gap-1 text-[11px] font-medium text-ink-3 transition-colors hover:text-ink-2">
                <ChevronRight size={11} strokeWidth={2} className="chev" aria-hidden="true" />
                instruction
              </summary>
              <div className="mt-1 text-[11px] leading-relaxed text-ink-2">{d.instruction}</div>
            </details>
            <pre className="mt-2 max-h-72 flex-1 overflow-auto whitespace-pre-wrap break-words border-t border-line bg-primary-softer/40 px-3 py-2 font-display text-[12px] leading-relaxed text-ink">
              {d.text}
            </pre>
          </div>
        ))}
      </div>
    </div>
  );
}
