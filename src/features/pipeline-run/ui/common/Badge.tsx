// Компактный бейдж-плашка (статусы/метки/оценки).
import type { ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

type Tone = "neutral" | "blue" | "green" | "red" | "amber" | "violet";

const TONES: Record<Tone, string> = {
  neutral: "bg-slate-800/70 text-slate-300 ring-slate-700",
  blue: "bg-blue-950/70 text-blue-300 ring-blue-800",
  green: "bg-emerald-950/70 text-emerald-300 ring-emerald-800",
  red: "bg-red-950/70 text-red-300 ring-red-800",
  amber: "bg-amber-950/70 text-amber-300 ring-amber-800",
  violet: "bg-violet-950/70 text-violet-300 ring-violet-800",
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
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset whitespace-nowrap",
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}