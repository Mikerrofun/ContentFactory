"use client";
// Мини-профиль: роль, переключатель Dev ⇄ Studio (только для роли dev) и выход.
// Используется в обоих контурах — в шапке User Studio и в Dev Workbench.
import { useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeftRight, Check, Loader2, LogOut } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { useContourTransition } from "@/shared/components/ContourTransition";
import { logoutRequest, setModeRequest } from "../api/auth-client";
import { useSession } from "../model/use-session";

export type Contour = "studio" | "dev";

const ROLE_LABEL: Record<"user" | "dev", string> = {
  dev: "Dev · Полный доступ",
  user: "User · Редакция",
};

const CONTOUR_COPY: Record<
  Contour,
  { target: string; subtitle: string; label: string; title: string }
> = {
  dev: {
    target: "User Studio",
    subtitle: "Посты, статистика и самообучение",
    label: "В Studio",
    title: "Перейти в User Studio",
  },
  studio: {
    target: "Dev Workbench",
    subtitle: "Пайплайн, прогоны и сравнение",
    label: "В Dev",
    title: "Перейти в Dev Workbench",
  },
};

const SPRING = { type: "spring", stiffness: 520, damping: 30 } as const;

export function MiniProfile({ contour }: { contour: Contour }) {
  const router = useRouter();
  const { data, mutate } = useSession();
  const transition = useContourTransition();
  const [pending, setPending] = useState<"mode" | "logout" | null>(null);
  const [switched, setSwitched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const role = data?.authenticated ? data.role : null;
  const roleLabel = role ? ROLE_LABEL[role] : "…";
  const copy = CONTOUR_COPY[contour];

  const handleSwitch = async (event: MouseEvent<HTMLButtonElement>) => {
    if (pending) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const origin = {
      x: ((rect.left + rect.width / 2) / window.innerWidth) * 100,
      y: ((rect.top + rect.height / 2) / window.innerHeight) * 100,
    };
    const next = contour === "dev" ? "user" : "dev";
    setError(null);
    setSwitched(false);
    setPending("mode");
    try {
      const result = await setModeRequest(next);
      setSwitched(true);
      await transition.start({
        title: copy.target,
        subtitle: copy.subtitle,
        origin,
        run: async () => {
          await mutate();
          router.push(result.redirectTo);
          router.refresh();
        },
      });
      // Если навигация почему-то не увела со страницы — возвращаем кнопку в покой.
      setPending(null);
      setSwitched(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось переключить режим");
      setPending(null);
      setSwitched(false);
    }
  };

  const handleLogout = async () => {
    if (pending) return;
    setError(null);
    setPending("logout");
    try {
      await logoutRequest();
      await mutate();
      router.replace("/login");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось выйти");
      setPending(null);
    }
  };

  const switchState = switched ? "done" : pending === "mode" ? "pending" : "idle";

  return (
    <div className="relative flex items-center gap-1.5">
      <span
        className="hidden h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 sm:inline-flex"
        title="Роль текущей сессии"
      >
        <span
          aria-hidden="true"
          className={cn("h-1.5 w-1.5 rounded-full", role === "dev" ? "bg-primary" : "bg-ink-3")}
        />
        {roleLabel}
      </span>

      {role === "dev" ? (
        <motion.button
          type="button"
          onClick={handleSwitch}
          disabled={pending !== null}
          title={copy.title}
          aria-label={copy.title}
          aria-busy={pending === "mode"}
          data-snapshot-hide
          whileHover={pending ? undefined : { y: -1 }}
          whileTap={pending ? undefined : { scale: 0.955 }}
          transition={SPRING}
          className="group relative inline-flex h-8 items-center gap-1.5 overflow-hidden rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 shadow-sm transition-colors duration-200 hover:border-primary/50 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-progress"
        >
          <motion.span
            aria-hidden="true"
            className="absolute inset-0 bg-primary-soft/80"
            initial={false}
            animate={{ opacity: pending === "mode" ? 1 : 0 }}
            transition={{ duration: 0.28, ease: "easeOut" }}
          />

          <span className="relative flex h-3.5 w-3.5 items-center justify-center">
            <AnimatePresence mode="wait" initial={false}>
              {switchState === "done" ? (
                <motion.span
                  key="done"
                  initial={{ scale: 0.4, opacity: 0, rotate: -45 }}
                  animate={{ scale: 1, opacity: 1, rotate: 0 }}
                  exit={{ scale: 0.4, opacity: 0 }}
                  transition={{ type: "spring", stiffness: 560, damping: 24 }}
                  className="absolute inset-0 flex items-center justify-center text-primary"
                >
                  <Check size={13} strokeWidth={2.6} aria-hidden="true" />
                </motion.span>
              ) : switchState === "pending" ? (
                <motion.span
                  key="spin"
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1, rotate: 360 }}
                  exit={{ scale: 0.6, opacity: 0 }}
                  transition={{
                    rotate: { repeat: Infinity, duration: 0.9, ease: "linear" },
                    scale: { duration: 0.18 },
                    opacity: { duration: 0.18 },
                  }}
                  className="absolute inset-0 flex items-center justify-center text-primary"
                >
                  <Loader2 size={13} strokeWidth={2.2} aria-hidden="true" />
                </motion.span>
              ) : (
                <motion.span
                  key="idle"
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.6, opacity: 0 }}
                  transition={{ duration: 0.18 }}
                  className="absolute inset-0 flex items-center justify-center transition-transform duration-300 ease-out group-hover:rotate-180"
                >
                  <ArrowLeftRight size={13} strokeWidth={2} aria-hidden="true" />
                </motion.span>
              )}
            </AnimatePresence>
          </span>

          <span className="relative hidden min-w-24 overflow-hidden text-left md:inline-block">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={switchState}
                initial={{ y: 11, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: -11, opacity: 0 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                className={cn("block whitespace-nowrap", pending === "mode" && "text-primary")}
              >
                {switchState === "done"
                  ? "Открываю…"
                  : switchState === "pending"
                    ? "Переключаю…"
                    : copy.label}
              </motion.span>
            </AnimatePresence>
          </span>
        </motion.button>
      ) : null}

      <motion.button
        type="button"
        onClick={handleLogout}
        disabled={pending !== null}
        title="Выйти"
        aria-label="Выйти из аккаунта"
        data-snapshot-hide
        whileHover={pending ? undefined : { y: -1 }}
        whileTap={pending ? undefined : { scale: 0.93 }}
        transition={SPRING}
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-ink-3 shadow-sm transition-colors duration-200 hover:border-error/40 hover:text-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-progress"
      >
        <AnimatePresence mode="wait" initial={false}>
          {pending === "logout" ? (
            <motion.span
              key="logout-spin"
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1, rotate: 360 }}
              exit={{ opacity: 0, scale: 0.6 }}
              transition={{
                rotate: { repeat: Infinity, duration: 0.9, ease: "linear" },
                opacity: { duration: 0.16 },
                scale: { duration: 0.16 },
              }}
              className="flex"
            >
              <Loader2 size={14} strokeWidth={2} aria-hidden="true" />
            </motion.span>
          ) : (
            <motion.span
              key="logout-idle"
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.6 }}
              transition={{ duration: 0.16 }}
              className="flex"
            >
              <LogOut size={14} strokeWidth={2} aria-hidden="true" />
            </motion.span>
          )}
        </AnimatePresence>
      </motion.button>

      <AnimatePresence>
        {error ? (
          <motion.p
            key="profile-error"
            role="alert"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="absolute right-0 top-full z-30 mt-2 w-56 origin-top-right rounded-lg border border-error/25 bg-error-soft px-2.5 py-1.5 text-[11px] leading-snug text-error shadow-[var(--shadow-card)]"
          >
            {error}
          </motion.p>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
