import { PILLAR_LABELS, type InventoryStats } from "../../model/stats.types";
import { formatPct } from "../../lib/format";
import { SectionTitle, StudioCard, StudioCardHeader } from "../common/StudioCard";

function ChunkTypesCard({ inventory }: { inventory: InventoryStats }) {
  const maxTotal = Math.max(...inventory.byType.map((row) => row.total), 1);
  return (
    <StudioCard>
      <StudioCardHeader title="Чанки по типам" subtitle="Сколько материала каждого типа есть в базе" />
      <ul className="space-y-3 px-4 py-4">
        {inventory.byType.map((row) => (
          <li key={row.type}>
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="text-ink-2">{row.label}</span>
              <span className="shrink-0 tabular-nums text-ink-3">
                {row.humanFinal !== null ? (
                  <span className="mr-2 rounded bg-success-soft px-1.5 py-0.5 text-[10px] font-semibold text-success">
                    +{row.humanFinal} human
                  </span>
                ) : null}
                <span className="font-semibold text-ink">{row.total}</span>
              </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div
                className="h-full rounded-full bg-primary/80"
                style={{ width: `${Math.round((row.total / maxTotal) * 100)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </StudioCard>
  );
}

function RunwayCard({ inventory }: { inventory: InventoryStats }) {
  const maxWeeks = Math.max(...inventory.runway.map((row) => row.runwayWeeks), 1);
  return (
    <StudioCard>
      <StudioCardHeader
        title="Запас свежего ядра"
        subtitle="Чанки с depletion ≤ 0.7 без cooldown · 7 постов в неделю"
      />
      <ul className="space-y-3.5 px-4 py-4">
        {inventory.runway.map((row) => (
          <li key={row.pillar}>
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="min-w-0 truncate text-ink-2">{PILLAR_LABELS[row.pillar]}</span>
              <span className="shrink-0 tabular-nums text-ink-3">
                {row.fresh} шт.
                <span className="ml-2 inline-block w-14 text-right font-semibold text-ink">
                  {row.runwayWeeks.toFixed(1).replace(".", ",")} нед.
                </span>
              </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div
                className={`h-full rounded-full ${row.runwayWeeks >= 5 ? "bg-primary" : "bg-warning"}`}
                style={{ width: `${Math.round((row.runwayWeeks / maxWeeks) * 100)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </StudioCard>
  );
}

function TopChunksCard({ inventory }: { inventory: InventoryStats }) {
  return (
    <StudioCard>
      <StudioCardHeader title="Самые изнашиваемые чанки" subtitle="Топ по useCount и depletion" />
      <ul className="divide-y divide-line">
        {inventory.topChunks.map((chunk) => (
          <li key={chunk.id} className="px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <p className="min-w-0 truncate text-xs font-medium text-ink" title={chunk.topic}>
                {chunk.topic}
              </p>
              <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
                {chunk.type}
              </span>
            </div>
            <div className="mt-2 flex items-center gap-3">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                <div
                  className={`h-full rounded-full ${chunk.depletionPct >= 70 ? "bg-warning" : "bg-primary/75"}`}
                  style={{ width: `${chunk.depletionPct}%` }}
                />
              </div>
              <span className="shrink-0 text-[11px] tabular-nums text-ink-3">
                {formatPct(chunk.depletionPct)} · {chunk.useCount}×
              </span>
            </div>
          </li>
        ))}
      </ul>
    </StudioCard>
  );
}

export function InventorySection({ inventory }: { inventory: InventoryStats }) {
  return (
    <section>
      <SectionTitle
        title="Здоровье базы знаний"
        subtitle="Запас материала по типам и пилларам — чтобы недельный план не упёрся в повторы."
      />
      <div className="grid gap-3 lg:grid-cols-3">
        <ChunkTypesCard inventory={inventory} />
        <RunwayCard inventory={inventory} />
        <TopChunksCard inventory={inventory} />
      </div>
    </section>
  );
}
