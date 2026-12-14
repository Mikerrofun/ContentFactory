// Блок 8: Final (G7). title + body + модель/fallback + статус.
import type { FinalData } from "../../model/types";
import { Badge } from "../common/Badge";

export function FinalBlock({ data }: { data: FinalData }) {
  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center gap-1.5 px-4">
        <Badge tone="green">{data.status}</Badge>
        <Badge tone="blue">{data.model}</Badge>
        {data.fallback ? <Badge tone="amber">fallback</Badge> : null}
      </div>
      <div className="px-4">
        <div className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">заголовок</div>
        <div className="mt-1 font-display text-xl font-semibold leading-snug text-ink text-balance">
          {data.title}
        </div>
      </div>
      <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words border-t border-line bg-primary-softer/40 px-4 py-3 font-display text-[13px] leading-relaxed text-ink">
        {data.body}
      </pre>
    </div>
  );
}
