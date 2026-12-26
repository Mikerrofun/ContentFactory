import type { ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

export function StudioCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section
      className={cn("rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]", className)}
    >
      {children}
    </section>
  );
}

export function StudioCardHeader({
  title,
  subtitle,
  right,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-start justify-between gap-3 border-b border-line px-4 py-3", className)}>
      <div className="min-w-0">
        <h3 className="truncate font-display text-[15px] font-semibold leading-snug tracking-tight text-ink">
          {title}
        </h3>
        {subtitle ? <p className="mt-0.5 text-xs leading-relaxed text-ink-3">{subtitle}</p> : null}
      </div>
      {right ? <div className="flex shrink-0 items-center gap-2">{right}</div> : null}
    </div>
  );
}

export function SectionTitle({
  title,
  subtitle,
  meta,
}: {
  title: string;
  subtitle?: string;
  meta?: ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <h2 className="font-display text-xl font-semibold tracking-tight text-ink">{title}</h2>
        {subtitle ? <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-3">{subtitle}</p> : null}
      </div>
      {meta ? <div className="flex shrink-0 items-center gap-2 text-xs text-ink-3">{meta}</div> : null}
    </div>
  );
}
