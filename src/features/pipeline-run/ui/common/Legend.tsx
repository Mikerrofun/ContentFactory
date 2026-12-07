// Легенда «пиллар → углы» (шапка Drafts/Judge).
import { Badge } from "./Badge";

export function Legend({ legend }: { legend: Record<string, string[]> }) {
  const entries = Object.entries(legend);
  if (entries.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-4 py-2">
      <span className="text-[11px] uppercase tracking-wide text-slate-600">пиллар → углы</span>
      {entries.map(([pillar, angles]) => (
        <span key={pillar} className="inline-flex items-center gap-1">
          <Badge tone="blue">{pillar}</Badge>
          <span className="text-[11px] text-slate-500">{angles.join(" · ")}</span>
        </span>
      ))}
    </div>
  );
}