import { Hourglass } from "lucide-react";
import type { ReservedMetric } from "../../model/stats.types";
import { SectionTitle } from "../common/StudioCard";

export function ReservedSection({ reserved }: { reserved: ReadonlyArray<ReservedMetric> }) {
  return (
    <section id="learning" className="scroll-mt-28">
      <SectionTitle
        title="Метрики редакции и самообучения"
        subtitle="Зарезервированные слоты под Этапы 3–6: структура готова, данные появятся после запуска."
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {reserved.map((slot) => (
          <article
            key={slot.id}
            className="rounded-2xl border border-dashed border-line-strong bg-surface-2/40 p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-3 ring-1 ring-line">
                {slot.stage}
              </span>
              <Hourglass size={14} strokeWidth={2} aria-hidden="true" className="text-ink-3" />
            </div>
            <h3 className="mt-2.5 font-display text-base font-semibold tracking-tight text-ink">
              {slot.title}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-3">{slot.description}</p>
            <p className="mt-3 rounded-lg bg-surface px-2.5 py-1.5 font-mono text-[11px] text-ink-2 ring-1 ring-line">
              {slot.preview}
            </p>
            <p className="mt-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-3">
              Ожидает запуска · {slot.stage}
            </p>
          </article>
        ))}
      </div>
    </section>
  );
}
