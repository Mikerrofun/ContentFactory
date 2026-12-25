import type { ReactNode } from "react";

export function StudioPageHeader({
  eyebrow,
  title,
  description,
  aside,
}: {
  eyebrow: ReactNode;
  title: string;
  description: string;
  aside?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-3">
          {eyebrow}
        </div>
        <h1 className="mt-2.5 text-balance font-display text-3xl font-semibold tracking-tight text-ink sm:text-[34px] sm:leading-tight">
          {title}
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-2">{description}</p>
      </div>
      {aside ? <div className="flex shrink-0 flex-wrap items-center gap-2">{aside}</div> : null}
    </header>
  );
}
