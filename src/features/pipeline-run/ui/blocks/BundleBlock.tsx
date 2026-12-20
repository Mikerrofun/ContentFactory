// Блок 1: Bundle (retrieve). Контекст — свёрнут; чанки — бейджи; composition/counters — таблица; trace — 8 стадий.
import { ChevronRight } from "lucide-react";
import type { BundleData } from "../../model/types";
import { Badge } from "../common/Badge";
import { KVTable } from "../common/KVTable";

const ROLE_TONE: Record<string, "blue" | "violet" | "green" | "amber" | "neutral"> = {
  anchor: "blue",
  donor: "neutral",
  best: "amber",
  swipe: "violet",
  fact: "green",
  audience: "neutral",
};

export function BundleBlock({ data }: { data: BundleData }) {
  const compRows = Object.entries(data.composition).map(([k, v]) => ({ key: k, value: v }));
  const counterRows = Object.entries(data.counters).map(([k, v]) => ({ key: k, value: v }));

  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center gap-1.5 px-4">
        <Badge tone="blue">anchor {data.chunks.find((c) => c.role === "anchor")?.id ?? "—"}</Badge>
        <Badge tone={data.truncated ? "amber" : "neutral"}>{data.truncated ? "truncated" : "full"}</Badge>
        <Badge tone="neutral">proxy cov {data.proxy.typeCoverage}</Badge>
        <Badge tone="neutral">nearDup {data.proxy.nearDupSurvived}</Badge>
        <Badge tone={data.proxy.paragraphDupSurvived > 0 ? "amber" : "neutral"}>
          paraDup {data.proxy.paragraphDupSurvived}
        </Badge>
      </div>

      <details className="group px-4">
        <summary className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-ink-2 transition-colors hover:text-ink">
          <ChevronRight size={12} strokeWidth={2} className="chev" aria-hidden="true" />
          context (свёрнут)
        </summary>
        <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-line bg-surface-2/60 p-3 font-mono text-[11px] leading-relaxed text-ink-2">
          {data.context}
        </pre>
      </details>

      <div className="px-4">
        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">chunks</div>
        <div className="flex flex-wrap gap-1.5">
          {data.chunks.map((c) => (
            <Badge key={c.id} tone={ROLE_TONE[c.role] ?? "neutral"}>
              {c.id} · {c.type} · {c.role} · {c.score.toFixed(2)}
            </Badge>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 px-4 @lg:grid-cols-2">
        <div className="overflow-hidden rounded-xl border border-line">
          <div className="border-b border-line bg-surface-2/60 px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
            composition
          </div>
          <KVTable rows={compRows} />
        </div>
        <div className="overflow-hidden rounded-xl border border-line">
          <div className="border-b border-line bg-surface-2/60 px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
            counters
          </div>
          <KVTable rows={counterRows} />
        </div>
      </div>

      {data.trace && data.trace.length > 0 ? (
        <div className="px-4">
          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">trace · 8 стадий</div>
          <div className="space-y-1.5">
            {data.trace.map((s) => (
              <div key={s.stage} className="flex items-center gap-2 text-xs">
                <span className="w-24 shrink-0 font-mono text-[11px] text-ink-3">{s.stage}</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3">
                  <span
                    className="block h-full rounded-full bg-primary transition-all duration-500"
                    style={{ width: `${Math.min(100, s.items.length * 4)}%` }}
                  />
                </span>
                <span className="w-8 shrink-0 text-right font-mono text-[11px] tabular-nums text-ink-2">{s.items.length}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
