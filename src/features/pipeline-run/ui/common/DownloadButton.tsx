"use client";
// Кнопка «скачать данные»: собирает весь текст области и отдаёт файлом
// (.txt.gz, без CompressionStream — .txt). Область задаётся селектором target
// (атрибут data-download-target) — по умолчанию шаг, для карточки передаётся
// "[data-run]".
// В статичном снапшоте React не работает — там ту же кнопку обслуживает
// inline-скрипт из lib/download-script.ts (по атрибуту data-download-btn).
import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Download, X } from "lucide-react";
import { downloadBlockFile } from "../../lib/download";

type DownloadState = "idle" | "ok" | "fail";

const STATE_LABELS: Record<Exclude<DownloadState, "idle">, string> = {
  ok: "скачано",
  fail: "не удалось",
};

export function DownloadButton({
  target = "[data-step]",
  label = "скачать данные",
  ariaLabel = "Скачать данные этого блока файлом",
  prepare,
}: {
  target?: string;
  label?: string;
  ariaLabel?: string;
  // Готовит DOM к чтению (например, раскрывает шаги карточки) и возвращает
  // функцию восстановления прежнего вида.
  prepare?: () => Promise<() => void>;
}) {
  const [state, setState] = useState<DownloadState>("idle");

  const handleClick = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const button = event.currentTarget;
    const scope = button.closest<HTMLElement>(target);
    if (!scope) return;
    const restore = prepare ? await prepare() : undefined;
    let ok = false;
    try {
      ok = (await downloadBlockFile(scope)).ok;
    } catch (e) {
      console.error("[pipeline-run] не удалось скачать данные блока:", e);
    } finally {
      restore?.();
    }
    setState(ok ? "ok" : "fail");
    setTimeout(() => setState("idle"), 1600);
  };

  const Icon = state === "ok" ? Check : state === "fail" ? X : Download;

  return (
    <button
      type="button"
      onClick={handleClick}
      data-download-btn
      data-download-target={target}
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
