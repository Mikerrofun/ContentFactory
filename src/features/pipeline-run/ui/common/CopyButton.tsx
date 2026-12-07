"use client";
// Кнопка «скопировать данные блока»: кладёт в буфер весь текст шага целиком.
// В статичном снапшоте React не работает — там ту же кнопку обслуживает
// inline-скрипт из lib/copy-script.ts (по атрибуту data-copy-btn).
import { useState } from "react";
import { copyBlockText } from "../../lib/copy";

type CopyState = "idle" | "ok" | "fail";

const LABELS: Record<CopyState, string> = {
  idle: "копировать данные",
  ok: "скопировано",
  fail: "не удалось",
};

export function CopyButton() {
  const [state, setState] = useState<CopyState>("idle");

  const handleClick = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const step = event.currentTarget.closest<HTMLElement>("[data-step]");
    if (!step) return;
    const ok = await copyBlockText(step);
    setState(ok ? "ok" : "fail");
    setTimeout(() => setState("idle"), 1600);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      data-copy-btn
      className="rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100"
      title="Скопировать все данные этого блока в буфер обмена"
      aria-label="Скопировать все данные этого блока"
    >
      {LABELS[state]}
    </button>
  );
}
