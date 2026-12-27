"use client";
// Переиспользуемый выпадающий список в стиле Editorial Studio (замена нативного <select>).
import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/shared/lib/utils";

export interface StudioSelectOption<T extends string = string> {
  value: T;
  label: string;
  hint?: string;
}

export function StudioSelect<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  placeholder = "Выберите…",
  className,
  menuAlign = "left",
}: {
  options: ReadonlyArray<StudioSelectOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  placeholder?: string;
  className?: string;
  menuAlign?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState<number>(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxId = useId();

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const openMenu = () => {
    setHighlightedIdx(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  };

  const selectByIndex = (idx: number) => {
    const opt = options[idx];
    if (!opt) return;
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (options.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        openMenu();
      } else {
        setHighlightedIdx((prev) => (prev + 1) % options.length);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openMenu();
      } else {
        setHighlightedIdx((prev) => (prev <= 0 ? options.length - 1 : prev - 1));
      }
    } else if (event.key === "Home" && open) {
      event.preventDefault();
      setHighlightedIdx(0);
    } else if (event.key === "End" && open) {
      event.preventDefault();
      setHighlightedIdx(options.length - 1);
    } else if ((event.key === "Enter" || event.key === " ") && open) {
      event.preventDefault();
      if (highlightedIdx >= 0 && highlightedIdx < options.length) {
        selectByIndex(highlightedIdx);
      }
    }
  };

  return (
    <div ref={rootRef} className={cn("relative inline-block", className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleTriggerKeyDown}
        className={cn(
          "inline-flex h-8 max-w-full items-center justify-between gap-2 rounded-full border border-line bg-surface-2 px-3 text-xs font-medium text-ink outline-none transition-colors duration-150 hover:border-primary/45 hover:bg-surface-2/80 focus-visible:border-primary",
          open && "border-primary/60 bg-surface shadow-xs",
        )}
      >
        <span className="truncate">{selectedOption?.label ?? placeholder}</span>
        <ChevronDown
          size={13}
          strokeWidth={2}
          aria-hidden="true"
          className={cn(
            "shrink-0 text-ink-3 transition-transform duration-200",
            open && "rotate-180 text-primary",
          )}
        />
      </button>

      <AnimatePresence>
        {open ? (
          <motion.div
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            initial={{ opacity: 0, y: -4, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.97 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className={cn(
              "absolute top-full z-40 mt-1.5 max-h-64 min-w-[200px] max-w-[300px] overflow-y-auto rounded-2xl border border-line-strong bg-surface p-1 shadow-[var(--shadow-lift)]",
              menuAlign === "right" ? "right-0" : "left-0",
            )}
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === highlightedIdx;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightedIdx(idx)}
                  onClick={() => selectByIndex(idx)}
                  className={cn(
                    "flex w-full items-start justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition-colors",
                    isSelected
                      ? "bg-primary-softer font-semibold text-primary"
                      : isHighlighted
                        ? "bg-surface-2 text-ink"
                        : "text-ink-2 hover:bg-surface-2 hover:text-ink",
                  )}
                >
                  <div className="min-w-0">
                    <p className="leading-snug">{opt.label}</p>
                    {opt.hint ? (
                      <p className="mt-0.5 text-[10px] font-normal leading-snug text-ink-3">
                        {opt.hint}
                      </p>
                    ) : null}
                  </div>
                  <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                    {isSelected ? <Check size={13} strokeWidth={2.4} aria-hidden="true" /> : null}
                  </span>
                </button>
              );
            })}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
