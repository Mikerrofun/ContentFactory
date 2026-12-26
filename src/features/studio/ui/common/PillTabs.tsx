"use client";
// Компактный переключатель периода/фильтра с плавающей пилюлей (motion layoutId).
import { useId } from "react";
import { motion } from "motion/react";
import { cn } from "@/shared/lib/utils";

export interface PillTabOption<T extends string> {
  id: T;
  label: string;
  hint?: string;
}

const PILL_SPRING = { type: "spring", stiffness: 520, damping: 40, mass: 0.8 } as const;

export function PillTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  options: ReadonlyArray<PillTabOption<T>>;
  value: T;
  onChange: (id: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  const layoutId = useId();
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 p-1",
        className,
      )}
    >
      {options.map((option) => {
        const active = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            title={option.hint}
            onClick={() => onChange(option.id)}
            className={cn(
              "relative inline-flex items-center rounded-full px-3.5 py-1.5 text-xs font-medium outline-none transition-colors duration-200",
              active ? "text-on-primary" : "text-ink-2 hover:text-ink",
            )}
          >
            {active ? (
              <motion.span
                layoutId={layoutId}
                className="absolute inset-0 rounded-full bg-primary shadow-sm"
                transition={PILL_SPRING}
              />
            ) : null}
            <span className="relative">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
