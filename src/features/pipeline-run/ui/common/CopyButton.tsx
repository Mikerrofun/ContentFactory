"use client";
// Кнопка «скопировать данные»: кладёт в буфер весь текст области целиком.
// Область задаётся селектором target (атрибут data-copy-target) — по умолчанию
// шаг, для карточки передаётся "[data-run]".
// В статичном снапшоте React не работает — там ту же кнопку обслуживает
// inline-скрипт из lib/copy-script.ts (по атрибуту data-copy-btn).
import { useState } from "react";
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

  return (
    <button
      type="button"
      onClick={handleClick}
      data-copy-btn
      data-copy-target={target}
      className="rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100"
      title={ariaLabel}
      aria-label={ariaLabel}
    >
      {state === "idle" ? label : STATE_LABELS[state]}
    </button>
  );
}
