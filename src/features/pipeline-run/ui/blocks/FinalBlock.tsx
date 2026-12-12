// Блок 8: End-to-end generation (G7). title + body + модель/fallback + статус.
import type { EndToEndGenerationData } from "../../model/types";
import { Badge } from "../common/Badge";

export function EndToEndGenerationBlock({ data }: { data: EndToEndGenerationData }) {
  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center gap-2 px-4">
        <Badge tone="green">{data.status}</Badge>
        <Badge tone="blue">{data.model}</Badge>
        {data.fallback ? <Badge tone="amber">fallback</Badge> : null}
      </div>
      <div className="px-4">
        <div className="text-[11px] uppercase tracking-wide text-slate-600">заголовок</div>
        <div className="mt-1 text-lg font-semibold text-slate-100">{data.title}</div>
      </div>
      <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words border-t border-slate-800 px-4 py-3 font-mono text-xs text-slate-300">
        {data.body}
      </pre>
    </div>
  );
}