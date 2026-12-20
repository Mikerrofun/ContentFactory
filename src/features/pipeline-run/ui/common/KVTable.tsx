// KV-таблица (composition/counters/trace-снимки) — структурированно, без JSON-дампа.
import type { ReactNode } from "react";

export interface KVRow {
  key: string;
  value: ReactNode;
}

export function KVTable({ rows, columns = 2 }: { rows: KVRow[]; columns?: 1 | 2 }) {
  return (
    <div className={columns === 2 ? "grid grid-cols-1 gap-x-6 px-4 py-3 @2xl:grid-cols-2" : "px-4 py-3"}>
      {rows.map((r) => (
        <div
          key={r.key}
          className="flex items-baseline justify-between gap-3 border-b border-dotted border-line py-1.5 text-xs last:border-b-0"
        >
          <span className="text-ink-3">{r.key}</span>
          <span className="font-medium tabular-nums text-ink">{r.value}</span>
        </div>
      ))}
    </div>
  );
}
