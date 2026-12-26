// Клиентские вызовы auth API: вход, выход, переключение режима, чтение сессии.
import type { AuthMode, AuthRole } from "@/shared/lib/auth/types";

export interface LoginResult {
  role: AuthRole;
  mode: AuthMode;
  redirectTo: string;
}

export type SessionState =
  | { authenticated: false }
  | { authenticated: true; role: AuthRole; mode: AuthMode };

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body?.error === "string" && body.error.length > 0) return body.error;
  } catch {
    // Ответ без JSON — используем запасной текст.
  }
  return fallback;
}

// Сигнатура без аргументов: SWR передаёт в fetcher ключ, а нам он не нужен.
export async function fetchSession(): Promise<SessionState> {
  const response = await fetch("/api/auth/session", { cache: "no-store" });
  if (response.status === 401) return { authenticated: false };
  if (!response.ok) throw new Error(await readErrorMessage(response, "Не удалось получить данные сессии"));
  return (await response.json()) as SessionState;
}

export async function loginRequest(password: string): Promise<LoginResult> {
  const response = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!response.ok) throw new Error(await readErrorMessage(response, "Не удалось войти"));
  return (await response.json()) as LoginResult;
}

export async function logoutRequest(): Promise<void> {
  const response = await fetch("/api/auth/logout", { method: "POST" });
  if (!response.ok) throw new Error(await readErrorMessage(response, "Не удалось выйти"));
}

export async function setModeRequest(mode: AuthMode): Promise<{ mode: AuthMode; redirectTo: string }> {
  const response = await fetch("/api/auth/mode", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
  });
  if (!response.ok) throw new Error(await readErrorMessage(response, "Не удалось переключить режим"));
  return (await response.json()) as { mode: AuthMode; redirectTo: string };
}
