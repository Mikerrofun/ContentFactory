"use client";
// Липкая якорная мини-навигация для подробных режимов (Cron и Dev).
import { useEffect, useState } from "react";
import { cn } from "@/shared/lib/utils";

export interface StatsAnchorItem {
  id: string;
  label: string;
}

export const STATS_ANCHORS: ReadonlyArray<StatsAnchorItem> = [
  { id: "economics", label: "Экономика" },
  { id: "reliability", label: "Ошибки и модели" },
  { id: "quality", label: "Качество и промпты" },
  { id: "inventory", label: "База чанков" },
  { id: "runs", label: "Все прогоны" },
  { id: "learning", label: "Обучение" },
];

export function StatsAnchorNav({ anchors = STATS_ANCHORS }: { anchors?: ReadonlyArray<StatsAnchorItem> }) {
  const [activeId, setActiveId] = useState<string>(anchors[0]?.id ?? "economics");

  useEffect(() => {
    if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
    const elements = anchors
      .map((a) => document.getElementById(a.id))
      .filter((el): el is HTMLElement => el !== null);
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveId(visible[0].target.id);
        }
      },
      { rootMargin: "-110px 0px -65% 0px", threshold: 0 },
    );

    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, [anchors]);

  const handleClick = (id: string) => {
    setActiveId(id);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <nav
      aria-label="Навигация по разделам статистики"
      className="sticky top-[57px] z-20 -mx-4 border-y border-line/80 bg-background/90 px-4 py-2 backdrop-blur-md md:-mx-6 md:px-6"
    >
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {anchors.map((item) => {
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleClick(item.id)}
              className={cn(
                "shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors",
                active
                  ? "bg-primary text-on-primary shadow-xs"
                  : "text-ink-2 hover:bg-surface-2 hover:text-ink",
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
