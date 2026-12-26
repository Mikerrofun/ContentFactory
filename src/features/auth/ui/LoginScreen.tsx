"use client";
// Экран входа: один пароль из .env, роль (user | dev) определяется на сервере.
import { useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { mutate } from "swr";
import {
  ArrowRight,
  CircleAlert,
  Eye,
  EyeOff,
  Feather,
  Gauge,
  Lock,
  PenLine,
} from "lucide-react";
import { ThemeToggle } from "@/shared/components/ThemeToggle";
import { loginRequest } from "../api/auth-client";
import { SESSION_KEY } from "../model/use-session";

interface LoginScreenProps {
  /** Сообщение об ошибке конфигурации с сервера (например, нет переменных окружения). */
  configError?: boolean;
}

export function LoginScreen({ configError = false }: LoginScreenProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const serverConfigError = configError || searchParams.get("error") === "config";

  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    if (password.length === 0) {
      setError("Введите пароль доступа");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const result = await loginRequest(password);
      // В SWR-кэше мог остаться { authenticated: false } после выхода — фиксируем
      // новую сессию сразу, иначе мини-профиль не обновится без перезагрузки.
      await mutate(
        SESSION_KEY,
        { authenticated: true, role: result.role, mode: result.mode },
        { revalidate: false },
      );
      setPassword("");
      router.replace(result.redirectTo);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось войти");
    } finally {
      // Next.js сохраняет состояние скрытых маршрутов — после выхода и возврата
      // на /login форма должна быть снова готова к вводу.
      setSubmitting(false);
    }
  };

  return (
    <main className="relative flex min-h-screen flex-col">
      <div className="absolute right-4 top-4 z-10 md:right-6 md:top-6">
        <ThemeToggle />
      </div>

      <div className="mx-auto grid w-full max-w-5xl flex-1 items-center gap-10 px-5 py-16 sm:px-8 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-16">
        <section aria-labelledby="login-heading" className="min-w-0">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary text-on-primary shadow-sm"
            >
              <Feather size={20} strokeWidth={1.8} />
            </span>
            <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-3">
              ContentFactory · Studio
            </span>
          </div>

          <h1
            id="login-heading"
            className="mt-6 max-w-xl text-balance font-display text-4xl leading-[1.05] tracking-tight text-ink sm:text-5xl"
          >
            Редакционный конвейер <span className="italic text-primary">в одном окне</span>
          </h1>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-ink-2">
            User Studio — недельные посты, статистика и самообучение. Dev Workbench — отладка
            пайплайна и сравнение прогонов.
          </p>

          <dl className="mt-8 grid max-w-lg gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-line bg-surface/70 p-4">
              <dt className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-3">
                <PenLine size={14} strokeWidth={2} aria-hidden="true" />
                User Studio
              </dt>
              <dd className="mt-1.5 text-sm leading-relaxed text-ink-2">
                Посты, статистика и самообучение редакции.
              </dd>
            </div>
            <div className="rounded-2xl border border-line bg-surface/70 p-4">
              <dt className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-3">
                <Gauge size={14} strokeWidth={2} aria-hidden="true" />
                Dev Workbench
              </dt>
              <dd className="mt-1.5 text-sm leading-relaxed text-ink-2">
                Прогоны пайплайна, 11 шагов и сравнение.
              </dd>
            </div>
          </dl>
        </section>

        <section
          aria-label="Вход в систему"
          className="rounded-3xl border border-line bg-surface p-6 shadow-[var(--shadow-lift)] sm:p-7"
        >
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-3">
            <Lock size={13} strokeWidth={2} aria-hidden="true" />
            Закрытый доступ
          </div>
          <h2 className="mt-3 font-display text-2xl font-semibold text-ink">Вход в кабинет</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-2">
            Один пароль — система сама определит вашу роль и последний режим.
          </p>

          {serverConfigError ? (
            <p
              role="alert"
              className="mt-4 rounded-xl border border-warning/30 bg-warning-soft px-3 py-2.5 text-xs leading-relaxed text-warning"
            >
              Сервер не настроен: добавьте <code className="font-mono">USER_ACCESS_PASSWORD</code>,{" "}
              <code className="font-mono">DEV_ACCESS_PASSWORD</code> и{" "}
              <code className="font-mono">SESSION_SECRET</code> в переменные окружения проекта.
            </p>
          ) : null}

          <form className="mt-6 space-y-4" onSubmit={handleSubmit} noValidate>
            <div>
              <label htmlFor="access-password" className="text-xs font-medium text-ink-2">
                Пароль доступа
              </label>
              <div className="relative mt-1.5">
                <input
                  id="access-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  autoFocus
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "login-error" : undefined}
                  placeholder="••••••••••••"
                  className="h-11 w-full rounded-xl border border-line-strong bg-background px-3.5 pr-11 text-sm text-ink shadow-inner transition-colors placeholder:text-ink-3/60 focus:border-primary focus:outline-none focus:ring-4 focus:ring-[var(--ring)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((visible) => !visible)}
                  aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
                  aria-pressed={showPassword}
                  className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-ink-3 transition-colors hover:text-ink"
                >
                  {showPassword ? (
                    <EyeOff size={16} strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <Eye size={16} strokeWidth={2} aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {error ? (
              <p
                id="login-error"
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-error/25 bg-error-soft/60 px-3 py-2.5 text-xs leading-relaxed text-error"
              >
                <CircleAlert size={14} strokeWidth={2} aria-hidden="true" className="mt-0.5 shrink-0" />
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-on-primary shadow-sm transition-colors duration-200 hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? "Проверяю…" : "Войти"}
              <ArrowRight size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          </form>

          <p className="mt-4 text-[11px] leading-relaxed text-ink-3">
            Сессия хранится 30 дней в защищённой HttpOnly-cookie. Пароли задаются только в
            переменных окружения сервера.
          </p>
        </section>
      </div>
    </main>
  );
}
