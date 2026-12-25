"use client";
// Нижняя скруглённая панель-свитчер User Studio: 3 вкладки, удобно и на телефоне,
// и на десктопе (по центру снизу, с отступом под safe-area).
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "motion/react";
import { ChartColumn, PenLine, Sparkles, type LucideIcon } from "lucide-react";
import { cn } from "@/shared/lib/utils";

interface DockTab {
  href: string;
  label: string;
  icon: LucideIcon;
}

const TABS: ReadonlyArray<DockTab> = [
  { href: "/studio/posts", label: "Посты", icon: PenLine },
  { href: "/studio/stats", label: "Статистика", icon: ChartColumn },
  { href: "/studio/learning", label: "Самообучение", icon: Sparkles },
];

const PILL_SPRING = { type: "spring", stiffness: 480, damping: 38, mass: 0.9 } as const;

export function StudioDock() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Разделы User Studio"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[calc(0.85rem+env(safe-area-inset-bottom))]"
    >
      <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-line-strong/70 bg-surface/90 p-1.5 shadow-[var(--shadow-lift)] backdrop-blur-xl">
        {TABS.map((tab) => {
          const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          const Icon = tab.icon;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative inline-flex flex-col items-center gap-0.5 rounded-full px-4 py-2 text-[10px] font-semibold tracking-wide outline-none transition-colors duration-200 sm:flex-row sm:gap-2 sm:px-4 sm:py-2 sm:text-[13px] sm:font-medium",
                active ? "text-on-primary" : "text-ink-2 hover:text-ink",
              )}
            >
              {active ? (
                <motion.span
                  layoutId="studio-dock-active"
                  className="absolute inset-0 rounded-full bg-primary shadow-sm"
                  transition={PILL_SPRING}
                />
              ) : null}
              <Icon size={17} strokeWidth={2} aria-hidden="true" className="relative" />
              <span className="relative">{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
