// Компактный бейдж-плашка (статусы/метки/оценки).
import type { ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

type Tone = "neutral" | "blue" | "green" | "red" | "amber" | "violet";

const TONES: Record<Tone, string> = {
  neutral: "bg-surface-2 text-ink-2 ring-line-strong",
  blue: "bg-info-soft text-info ring-info/25",
  green: "bg-success-soft text-success ring-success/25",
  red: "bg-error-soft text-error ring-error/25",
  amber: "bg-warning-soft text-warning ring-warning/30",
  violet: "bg-plum-soft text-plum ring-plum/25",
};

export function Badge({
  children,
  tone = "neutral",
  className,
}: {
  children: ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium leading-5 ring-1 ring-inset whitespace-nowrap tabular-nums",
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
