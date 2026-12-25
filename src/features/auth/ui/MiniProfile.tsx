"use client";
// Мини-профиль: роль, переключатель Dev ⇄ Studio (только для роли dev) и выход.
// Используется в обоих контурах — в шапке User Studio и в Dev Workbench.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, LogOut } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { logoutRequest, setModeRequest } from "../api/auth-client";
import { useSession } from "../model/use-session";

export type Contour = "studio" | "dev";

const ROLE_LABEL: Record<"user" | "dev", string> = {
  dev: "Dev · Полный доступ",
  user: "User · Редакция",
};

export function MiniProfile({ contour }: { contour: Contour }) {
  const router = useRouter();
  const { data, mutate } = useSession();
  const [pending, setPending] = useState<"mode" | "logout" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const role = data?.authenticated ? data.role : null;
  const roleLabel = role ? ROLE_LABEL[role] : "…";
  const switchTitle = contour === "dev" ? "Перейти в User Studio" : "Перейти в Dev Workbench";
  const switchLabel = contour === "dev" ? "В Studio" : "В Dev";

  const handleSwitch = async () => {
    const next = contour === "dev" ? "user" : "dev";
    setError(null);
    setPending("mode");
    try {
      const result = await setModeRequest(next);
      await mutate();
      router.push(result.redirectTo);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось переключить режим");
    } finally {
      setPending(null);
    }
  };

  const handleLogout = async () => {
    setError(null);
    setPending("logout");
    try {
      await logoutRequest();
      await mutate();
      router.replace("/login");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось выйти");
    } finally {
      // Next.js может сохранить состояние скрытого маршрута — сбрасываем всегда.
      setPending(null);
    }
  };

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
        <button
          type="button"
          onClick={handleSwitch}
          disabled={pending !== null}
          title={switchTitle}
          aria-label={switchTitle}
          data-snapshot-hide
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 shadow-sm transition-colors duration-200 hover:border-primary/40 hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ArrowLeftRight size={13} strokeWidth={2} aria-hidden="true" />
          <span className="hidden md:inline">{pending === "mode" ? "Переключаю…" : switchLabel}</span>
        </button>
      ) : null}

      <button
        type="button"
        onClick={handleLogout}
        disabled={pending !== null}
        title="Выйти"
        aria-label="Выйти из аккаунта"
        data-snapshot-hide
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-ink-3 shadow-sm transition-colors duration-200 hover:border-error/40 hover:text-error disabled:cursor-not-allowed disabled:opacity-50"
      >
        <LogOut size={14} strokeWidth={2} aria-hidden="true" />
      </button>

      {error ? (
        <p
          role="alert"
          className="absolute right-0 top-full z-30 mt-2 w-56 rounded-lg border border-error/25 bg-error-soft px-2.5 py-1.5 text-[11px] leading-snug text-error shadow-[var(--shadow-card)]"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
