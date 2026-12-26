"use client";
// Оболочка User Studio: тонкая верхняя шапка (бренд + тема + мини-профиль),
// контент и нижняя панель-свитчер.
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MotionConfig, motion } from "motion/react";
import { Feather } from "lucide-react";
import { ThemeToggle } from "@/shared/components/ThemeToggle";
import { MiniProfile } from "@/features/auth/ui/MiniProfile";
import { StudioDock } from "./StudioDock";

export function StudioShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-screen flex-col">
        <header className="sticky top-0 z-30 border-b border-line bg-surface/85 backdrop-blur-md">
          <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-2 px-4 md:px-6">
            <Link
              href="/studio/stats"
              className="flex min-w-0 items-center gap-2.5 rounded-lg outline-none"
              aria-label="ContentFactory Studio — на главную вкладку"
            >
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary text-on-primary shadow-sm"
              >
                <Feather size={16} strokeWidth={1.8} />
              </span>
              <span className="min-w-0 truncate font-display text-[15px] font-semibold leading-tight text-ink">
                ContentFactory <span className="font-normal text-ink-3">· Studio</span>
              </span>
            </Link>

            <div className="flex shrink-0 items-center gap-2">
              <ThemeToggle />
              <MiniProfile contour="studio" />
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-32 pt-6 md:px-6 md:pt-9">
          <motion.div
            key={pathname}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
          >
            {children}
          </motion.div>
        </main>

        <StudioDock />
      </div>
    </MotionConfig>
  );
}
