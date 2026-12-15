"use client";
// Сегментированный переключатель с «плавающей» пилюлей: активный сегмент
// подсвечивается общей motion-пилюлей (layoutId), которая плавно переезжает
// между сегментами по пружине.
import { useId } from "react";
import { motion } from "motion/react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/shared/lib/utils";

export type SegmentedOption<T extends string> = {
  id: T;
  label: string;
  icon?: LucideIcon;
  hint?: string;
};

const PILL_SPRING = { type: "spring", stiffness: 550, damping: 42, mass: 0.9 } as const;

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  role = "group",
  className,
}: {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (id: T) => void;
  ariaLabel: string;
  role?: "tablist" | "group";
  className?: string;
}) {
  const layoutId = useId();
  return (
    <div
      className={cn(
        "inline-flex flex-wrap gap-1 rounded-xl border border-line bg-surface-2 p-1",
        className,
      )}
      role={role}
      aria-label={ariaLabel}
    >
      {options.map((option) => {
        const Icon = option.icon;
        const active = option.id === value;
        return (
          <motion.button
            key={option.id}
            type="button"
            role={role === "tablist" ? "tab" : undefined}
            aria-selected={role === "tablist" ? active : undefined}
            aria-pressed={role === "group" ? active : undefined}
            title={option.hint}
            onClick={() => onChange(option.id)}
            whileTap={{ scale: 0.96 }}
            transition={{ type: "spring", stiffness: 500, damping: 35 }}
            className={cn(
              "relative inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium outline-none transition-colors duration-200",
              active ? "text-primary" : "text-ink-2 hover:text-ink",
            )}
          >
            {active ? (
              <motion.span
                layoutId={layoutId}
                aria-hidden="true"
                className="absolute inset-0 rounded-lg bg-surface shadow-sm ring-1 ring-line-strong"
                transition={PILL_SPRING}
              />
            ) : null}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {Icon ? <Icon size={14} strokeWidth={2} aria-hidden="true" /> : null}
              {option.label}
            </span>
          </motion.button>
        );
      })}
    </div>
  );
}
