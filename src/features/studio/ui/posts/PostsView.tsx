// Вкладка «Посты» User Studio (Этап 1): макет недельного выпуска 7 слотов × 3 варианта
// на статических мок-данных. Живое ранжирование и редактор — на Этапе 3.
import {
  Check,
  CircleDot,
  Clock,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { postsMock } from "../../mocks/posts.mock";
import { PILLAR_LABELS, type PillarId } from "../../model/stats.types";
import type { PostSlot, PostSlotStatus, PostVariant, PostsMock } from "../../model/posts.types";
import { DemoBadge } from "../common/DemoBadge";
import { StudioPageHeader } from "../common/StudioPageHeader";
import { SectionTitle, StudioCard, StudioCardHeader } from "../common/StudioCard";

const STATUS_META: Record<PostSlotStatus, { label: string; className: string; icon: LucideIcon }> = {
  review: { label: "На ревью", className: "bg-info-soft text-info ring-info/25", icon: CircleDot },
  approved: { label: "Утверждён", className: "bg-success-soft text-success ring-success/25", icon: Check },
  generating: { label: "Генерируется", className: "bg-warning-soft text-warning ring-warning/30", icon: Clock },
};

const PILLAR_TONE: Record<PillarId, string> = {
  PROOF: "bg-info-soft text-info",
  METHOD: "bg-primary-soft text-primary",
  TRUST: "bg-plum-soft text-plum",
  HUMAN: "bg-warning-soft text-warning",
};

function VariantRow({ variant, isWinner }: { variant: PostVariant; isWinner: boolean }) {
  return (
    <li
      className={cn(
        "rounded-xl border px-3 py-2.5 transition-colors",
        isWinner ? "border-primary/35 bg-primary-softer" : "border-line bg-surface",
      )}
    >
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums",
            variant.rank === 1
              ? "bg-primary text-on-primary"
              : "bg-surface-2 text-ink-2 ring-1 ring-inset ring-line-strong",
          )}
          aria-label={`Место ${variant.rank}`}
        >
          {variant.rank}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium leading-snug text-ink">{variant.title}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-3">
            <span className="font-mono">{variant.angle}</span>
            <span aria-hidden="true">·</span>
            <span>профиль {variant.modelProfile}</span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-ink-2 tabular-nums">судья {variant.judgeScore.toFixed(1)}</span>
          </p>
        </div>
        {isWinner ? (
          <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md bg-success-soft px-1.5 py-0.5 text-[10px] font-semibold text-success">
            <Check size={11} strokeWidth={2.4} aria-hidden="true" />
            выбран
          </span>
        ) : null}
      </div>
    </li>
  );
}

function SlotCard({ slot }: { slot: PostSlot }) {
  const status = STATUS_META[slot.status];
  const StatusIcon = status.icon;
  return (
    <article className="flex flex-col rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
      <div className="flex items-start gap-3 border-b border-line px-4 py-3">
        <div
          className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl border border-line bg-surface-2"
          aria-hidden="true"
        >
          <span className="text-[10px] font-semibold uppercase tracking-wide text-ink-3">{slot.day}</span>
          <span className="text-[11px] font-semibold leading-none text-ink">{slot.date.split(" ")[0]}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide",
                PILLAR_TONE[slot.pillar],
              )}
              title={PILLAR_LABELS[slot.pillar]}
            >
              {slot.pillar}
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset",
                status.className,
              )}
            >
              <StatusIcon size={11} strokeWidth={2.2} aria-hidden="true" />
              {status.label}
            </span>
          </div>
          <h3 className="mt-1.5 font-display text-[15px] font-semibold leading-snug tracking-tight text-ink">
            {slot.topic}
          </h3>
        </div>
      </div>

      <div className="flex-1 px-4 py-3">
        {slot.status === "generating" && slot.progress ? (
          <div>
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="text-ink-2">{slot.progress.label}</span>
              <span className="font-semibold text-ink tabular-nums">{slot.progress.pct}%</span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div
                className="h-full rounded-full bg-warning"
                style={{ width: `${slot.progress.pct}%` }}
              />
            </div>
            <div className="mt-4 space-y-2" aria-hidden="true">
              {[92, 74, 58].map((width) => (
                <div key={width} className="h-2.5 rounded-full bg-surface-2" style={{ width: `${width}%` }} />
              ))}
            </div>
            <p className="mt-4 text-[11px] leading-relaxed text-ink-3">
              Три варианта появятся после судьи черновиков — слот откроется для ревью автоматически.
            </p>
          </div>
        ) : (
          <>
            <ol className="space-y-2">
              {slot.variants.map((variant) => (
                <VariantRow
                  key={variant.rank}
                  variant={variant}
                  isWinner={slot.approvedRank === variant.rank}
                />
              ))}
            </ol>
            {slot.note ? (
              <p className="mt-3 rounded-lg bg-surface-2/60 px-2.5 py-1.5 text-[11px] leading-relaxed text-ink-2">
                {slot.note}
              </p>
            ) : null}
          </>
        )}
      </div>
    </article>
  );
}

function WeekSummary({ slots }: { slots: PostSlot[] }) {
  const counts = {
    review: slots.filter((slot) => slot.status === "review").length,
    approved: slots.filter((slot) => slot.status === "approved").length,
    generating: slots.filter((slot) => slot.status === "generating").length,
  };
  return (
    <div className="grid grid-cols-3 gap-2 sm:max-w-md">
      {(
        [
          { key: "review", label: "На ревью", value: counts.review },
          { key: "approved", label: "Утверждено", value: counts.approved },
          { key: "generating", label: "В работе", value: counts.generating },
        ] as const
      ).map((item) => (
        <div key={item.key} className="rounded-xl border border-line bg-surface px-3 py-2">
          <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">{item.label}</p>
          <p className="mt-0.5 font-display text-xl font-semibold leading-none text-ink tabular-nums">
            {item.value}
          </p>
        </div>
      ))}
    </div>
  );
}

function ArchiveCard({ archive }: { archive: PostsMock["archive"] }) {
  return (
    <StudioCard>
      <StudioCardHeader
        title="Архив выпусков"
        subtitle="Утверждённые недели и средний процент правок копирайтера (HED)"
      />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-left text-xs">
          <thead>
            <tr className="border-b border-line text-[10px] uppercase tracking-[0.12em] text-ink-3">
              <th scope="col" className="px-4 py-2.5 font-semibold">
                Неделя
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                Принято
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                Отклонено
              </th>
              <th scope="col" className="px-4 py-2.5 text-right font-semibold">
                Средний HED
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {archive.map((row) => (
              <tr key={row.week}>
                <th scope="row" className="px-4 py-2.5 font-medium text-ink">
                  {row.week}
                </th>
                <td className="px-3 py-2.5 text-right tabular-nums text-ink-2">
                  {row.approved} из 7
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums text-ink-2">{row.rejected}</td>
                <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-ink">
                  {row.avgEditPct}%
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </StudioCard>
  );
}

export function PostsView() {
  const { week, archive } = postsMock;

  return (
    <div className="space-y-8">
      <StudioPageHeader
        eyebrow={
          <>
            <span>User Studio</span>
            <span aria-hidden="true" className="text-ink-3/60">
              ·
            </span>
            <DemoBadge />
          </>
        }
        title="Недельный выпуск"
        description="7 слотов × 3 варианта: слепое сравнение, ранжирование 1-2-3 и финальная правка перед публикацией."
      />

      <WeekSummary slots={week.slots} />

      <section>
        <SectionTitle
          title={`${week.label} · ${week.range}`}
          subtitle="Карточки слотов: три варианта от разных профилей моделей, оценка судьи и статус ревью."
          meta={
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-primary" />
              {week.slots.length} слотов
            </span>
          }
        />
        <div className="grid gap-3 lg:grid-cols-2">
          {week.slots.map((slot) => (
            <SlotCard key={slot.id} slot={slot} />
          ))}
        </div>
      </section>

      <ArchiveCard archive={archive} />
    </div>
  );
}
