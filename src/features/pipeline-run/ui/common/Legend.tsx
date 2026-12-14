// Легенда «пиллар → углы» (шапка Drafts/Judge).
import { Badge } from "./Badge";

export function Legend({ legend }: { legend: Record<string, string[]> }) {
  const entries = Object.entries(legend);
  if (entries.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line bg-primary-softer/60 px-4 py-2">
      <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3">пиллар → углы</span>
      {entries.map(([pillar, angles]) => (
        <span key={pillar} className="inline-flex items-center gap-1.5">
          <Badge tone="blue">{pillar}</Badge>
          <span className="text-[11px] text-ink-2">{angles.join(" · ")}</span>
        </span>
      ))}
    </div>
  );
}
