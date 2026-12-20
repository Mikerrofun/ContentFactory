"use client";
// Переключатель темы: светлая (тёплая бумага) ↔ тёмная.
// Выбор хранится в localStorage ("cf.theme") и применяется атрибутом data-theme на <html>;
// стартовое значение до гидратации выставляет inline-скрипт в layout.tsx.
import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { cn } from "@/shared/lib/utils";

type Theme = "light" | "dark";

const STORAGE_KEY = "cf.theme";

const THEME_META_COLOR: Record<Theme, string> = {
  light: "#f4f3ee",
  dark: "#111412",
};

const listeners = new Set<() => void>();

function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "dark") root.setAttribute("data-theme", "dark");
  else root.removeAttribute("data-theme");
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_META_COLOR[theme]);
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

function getClientTheme(): Theme {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

function getServerTheme(): Theme {
  return "light";
}

function changeTheme(next: Theme): void {
  applyTheme(next);
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Без localStorage тема просто не запомнится между визитами.
  }
  listeners.forEach((listener) => listener());
}

export function ThemeToggle({ className }: { className?: string }) {
  const theme = useSyncExternalStore(subscribe, getClientTheme, getServerTheme);
  const isDark = theme === "dark";
  const label = isDark ? "Светлая тема" : "Тёмная тема";
  const ariaLabel = isDark ? "Переключить на светлую тему" : "Переключить на тёмную тему";

  return (
    <button
      type="button"
      onClick={() => changeTheme(isDark ? "light" : "dark")}
      title={label}
      aria-label={ariaLabel}
      data-snapshot-hide
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 shadow-sm transition-colors duration-200 hover:border-line-strong hover:text-ink",
        className,
      )}
    >
      {isDark ? (
        <Sun size={13} strokeWidth={2} aria-hidden="true" />
      ) : (
        <Moon size={13} strokeWidth={2} aria-hidden="true" />
      )}
      <span className="hidden md:inline">{label}</span>
    </button>
  );
}
