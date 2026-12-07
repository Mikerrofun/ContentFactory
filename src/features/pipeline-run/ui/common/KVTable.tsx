// KV-таблица (composition/counters/trace-снимки) — структурированно, без JSON-дампа.
import type { ReactNode } from "react";

export interface KVRow {
  key: string;
  value: ReactNode;
}

export function KVTable({ rows, columns = 2 }: { rows: KVRow[]; columns?: 1 | 2 }) {
  return (
    <div className={columns === 2 ? "grid grid-cols-2 gap-x-6 gap-y-1 px-4 py-3" : "space-y-1 px-4 py-3"}>
      {rows.map((r) => (
        <div key={r.key} className="flex items-baseline justify-between gap-3 text-xs">
          <span className="text-slate-500">{r.key}</span>
          <span className="font-mono text-slate-200">{r.value}</span>
        </div>
      ))}
    </div>
  );
}