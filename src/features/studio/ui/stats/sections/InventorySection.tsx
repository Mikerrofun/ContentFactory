"use client";
// Секция #inventory: здоровье базы знаний (читается напрямую из таблицы Chunk).
// Остаётся видимой даже при пустом режиме (isEmpty === true).
import { motion } from "motion/react";
import { formatInt, formatPct } from "../../../lib/format";
import { PILLAR_LABELS, type InventorySnapshot } from "../../../model/stats.types";
import { SectionTitle, StudioCard, StudioCardHeader } from "../../common/StudioCard";

export function InventorySection({ inventory }: { inventory: InventorySnapshot | null }) {
  if (!inventory) {
    return (
      <section id="inventory" className="scroll-mt-28">
        <SectionTitle
          title="База знаний и Runway"
          subtitle="Актуальный срез базы чанков и запаса свежего ядра."
        />
        <StudioCard className="p-6 text-center text-xs text-ink-3">
          Данные по базе знаний ещё не загружены. Нажмите «Обновить».
        </StudioCard>
      </section>
    );
  }

  const maxTypeTotal = Math.max(...inventory.byType.map((r) => r.total), 1);
  const maxRunway = Math.max(...inventory.runway.map((r) => r.runwayWeeks), 1);
  const activeCooldowns = inventory.activeCooldownTotal ?? 0;
  const capacity = inventory.weeklyAnchorCapacity;

  return (
    <section id="inventory" className="scroll-mt-28">
      <SectionTitle
        title="База знаний и Runway"
        subtitle={`Всего ${formatInt(inventory.totalChunks)} чанков · на cooldown: ${formatInt(activeCooldowns)} · минимальный Runway ${inventory.minRunwayWeeks.toFixed(1).replace(".", ",")} нед.`}
      />

      <div className="grid gap-3 lg:grid-cols-3">
        {/* 6 типов чанков */}
        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="Чанки по типам"
            subtitle="Для best отдельно исходные и human_final"
          />
          <ul className="flex-1 space-y-3 p-4">
            {inventory.byType.map((row) => (
              <li key={row.type}>
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="min-w-0 truncate text-ink-2">{row.label}</span>
                  <span className="shrink-0 tabular-nums text-ink-3">
                    {row.humanFinalCount !== null ? (
                      <span className="mr-1.5 rounded bg-success-soft px-1.5 py-0.5 text-[10px] font-semibold text-success">
                        {row.baseCount ?? 0} + {row.humanFinalCount} human
                      </span>
                    ) : null}
                    <strong className="font-semibold text-ink">{formatInt(row.total)}</strong>
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${Math.round((row.total / maxTypeTotal) * 100)}%` }}
                    transition={{ duration: 0.4, ease: "easeOut" }}
                    className="h-full rounded-full bg-primary/85"
                  />
                </div>
                <p className="mt-1 text-[10px] text-ink-3 tabular-nums">
                  Доступно: {row.availableCount}
                  {row.avgDepletion !== null ? ` · ср. износ ${formatPct(row.avgDepletion * 100, 1)}` : ""}
                  {(row.cooldownCount ?? 0) > 0 ? ` · cooldown: ${row.cooldownCount}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </StudioCard>

        {/* Runway по 4 пилларам */}
        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="Запас свежего ядра (Runway)"
            subtitle="case + knowledge, depletion ≤ 0.7 без cooldown · 7 постов/нед."
          />
          <ul className="flex-1 space-y-4 p-4">
            {inventory.runway.map((row) => {
              const low = row.runwayWeeks < 4;
              return (
                <li key={row.pillar}>
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="min-w-0 truncate font-medium text-ink">
                      {PILLAR_LABELS[row.pillar]}
                    </span>
                    <span className="shrink-0 tabular-nums text-ink-3">
                      {row.freshCount} шт.
                      <strong
                        className={`ml-2 inline-block w-16 text-right font-semibold ${
                          low ? "text-warning" : "text-ink"
                        }`}
                      >
                        {row.runwayWeeks.toFixed(1).replace(".", ",")} нед.
                      </strong>
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{
                        width: `${Math.max(4, Math.round((row.runwayWeeks / maxRunway) * 100))}%`,
                      }}
                      transition={{ duration: 0.42, ease: "easeOut" }}
                      className={`h-full rounded-full ${low ? "bg-warning" : "bg-primary"}`}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
          {capacity ? (
            <div className="border-t border-line px-4 py-3">
              <div
                className={`rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${
                  capacity.ok
                    ? "border-success/30 bg-success-soft/50 text-success"
                    : "border-warning/40 bg-warning-soft/60 text-warning"
                }`}
              >
                <div className="font-semibold">
                  {capacity.ok
                    ? `Недельный запас якорей в норме (${capacity.totalUniqueAvailable} доступно, нужно ≥ ${capacity.requiredPosts})`
                    : `Риск нехватки якорей на неделю (${capacity.totalUniqueAvailable} из ${capacity.requiredPosts})`}
                </div>
                {!capacity.ok ? (
                  <div className="mt-0.5 text-[10px] opacity-90">
                    {capacity.missingPillars.length > 0
                      ? `Нет якорей для пилларов: ${capacity.missingPillars.join(", ")}. `
                      : ""}
                    Повторы: {capacity.repeatsAvailable}/{capacity.repeatsNeeded}.
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </StudioCard>

        {/* Топ-10 изношенных чанков ядра */}
        <StudioCard className="flex h-full flex-col">
          <StudioCardHeader
            title="Топ-10 изношенных чанков ядра"
            subtitle="По depletion и useCount (case / knowledge)"
          />
          {inventory.topDepleted.length === 0 ? (
            <div className="p-6 text-center text-xs text-ink-3">Чанки ядра не найдены</div>
          ) : (
            <ul className="max-h-[340px] flex-1 divide-y divide-line overflow-y-auto">
              {inventory.topDepleted.map((chunk) => (
                <li key={chunk.id} className="px-4 py-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="min-w-0 truncate text-xs font-medium text-ink" title={chunk.topic}>
                      {chunk.topic}
                    </p>
                    <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
                      {chunk.type}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2.5">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${chunk.depletionPct}%` }}
                        transition={{ duration: 0.38, ease: "easeOut" }}
                        className={`h-full rounded-full ${
                          chunk.depletionPct >= 70 ? "bg-warning" : "bg-primary/75"
                        }`}
                      />
                    </div>
                    <span className="shrink-0 text-[11px] tabular-nums text-ink-3">
                      {formatPct(chunk.depletionPct)} · {chunk.useCount}×
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </StudioCard>
      </div>
    </section>
  );
}
