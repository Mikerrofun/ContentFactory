"use client";
// Кнопка «скопировать данные»: кладёт в буфер весь текст области целиком.
// Область задаётся селектором target (атрибут data-copy-target) — по умолчанию
// шаг, для карточки передаётся "[data-run]".
// В статичном снапшоте React не работает — там ту же кнопку обслуживает
// inline-скрипт из lib/copy-script.ts (по атрибуту data-copy-btn).
import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Copy, X } from "lucide-react";
import { copyBlockText } from "../../lib/copy";

type CopyState = "idle" | "ok" | "fail";

const STATE_LABELS: Record<Exclude<CopyState, "idle">, string> = {
  ok: "скопировано",
  fail: "не удалось",
};

export function CopyButton({
  target = "[data-step]",
  label = "копировать данные",
  ariaLabel = "Скопировать все данные этого блока",
  prepare,
}: {
  target?: string;
  label?: string;
  ariaLabel?: string;
  // Готовит DOM к чтению (например, раскрывает шаги карточки) и возвращает
  // функцию восстановления прежнего вида.
  prepare?: () => Promise<() => void>;
}) {
  const [state, setState] = useState<CopyState>("idle");

  const handleClick = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const button = event.currentTarget;
    const scope = button.closest<HTMLElement>(target);
    if (!scope) return;
    const restore = prepare ? await prepare() : undefined;
    const ok = await copyBlockText(scope);
    restore?.();
    setState(ok ? "ok" : "fail");
    setTimeout(() => setState("idle"), 1600);
  };

  const Icon = state === "ok" ? Check : state === "fail" ? X : Copy;

  return (
    <button
      type="button"
      onClick={handleClick}
      data-copy-btn
      data-copy-target={target}
      className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-2 shadow-sm transition-all duration-200 hover:border-line-strong hover:text-ink hover:shadow active:scale-[0.97]"
      title={ariaLabel}
      aria-label={ariaLabel}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={state}
          initial={{ scale: 0.4, opacity: 0, rotate: -30 }}
          animate={{ scale: 1, opacity: 1, rotate: 0 }}
          exit={{ scale: 0.4, opacity: 0, rotate: 30 }}
          transition={{ type: "spring", stiffness: 600, damping: 28 }}
          className="flex"
        >
          <Icon size={12} strokeWidth={2} aria-hidden="true" />
        </motion.span>
      </AnimatePresence>
      {state === "idle" ? label : STATE_LABELS[state]}
    </button>
  );
}
