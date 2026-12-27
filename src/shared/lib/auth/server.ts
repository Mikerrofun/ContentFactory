// Серверная проверка сессии для Route Handlers (defense-in-depth поверх src/proxy.ts).
import { cookies } from "next/headers";
import { AuthConfigError, getAuthConfig } from "./config";
import { MODE_COOKIE, SESSION_COOKIE, resolveMode, verifySessionToken } from "./session";
import type { AuthSession } from "./types";

export async function getServerSession(): Promise<AuthSession | null> {
  const config = getAuthConfig();
  const store = await cookies();
  const payload = verifySessionToken(store.get(SESSION_COOKIE)?.value, config.sessionSecret);
  if (!payload) return null;
  return { role: payload.role, mode: resolveMode(store.get(MODE_COOKIE)?.value, payload.role) };
}

// Возвращает готовый ответ-отказ (401/403/503) или null, если доступ разрешён.
export async function requireDevSession(): Promise<Response | null> {
  let session: AuthSession | null;
  try {
    session = await getServerSession();
  } catch (error) {
    if (error instanceof AuthConfigError) {
      return Response.json({ error: error.message, code: "auth_not_configured" }, { status: 503 });
    }
    throw error;
  }
  if (!session) return Response.json({ error: "Требуется вход" }, { status: 401 });
  if (session.role !== "dev") return Response.json({ error: "Доступ только для роли dev" }, { status: 403 });
  return null;
}

// Доступ к API User Studio (/api/studio/*): разрешён обеим валидным ролям (user и dev).
export async function requireStudioSession(): Promise<Response | null> {
  let session: AuthSession | null;
  try {
    session = await getServerSession();
  } catch (error) {
    if (error instanceof AuthConfigError) {
      return Response.json({ error: error.message, code: "auth_not_configured" }, { status: 503 });
    }
    throw error;
  }
  if (!session) return Response.json({ error: "Требуется вход" }, { status: 401 });
  if (session.role !== "user" && session.role !== "dev") {
    return Response.json({ error: "Недостаточно прав" }, { status: 403 });
  }
  return null;
}
