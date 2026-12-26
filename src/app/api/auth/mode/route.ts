// POST /api/auth/mode — переключение последнего режима (user | dev), только для роли dev.
import { NextResponse } from "next/server";
import { AuthConfigError } from "@/shared/lib/auth/config";
import { authConfigErrorResponse } from "@/shared/lib/auth/http";
import { getServerSession } from "@/shared/lib/auth/server";
import { MODE_COOKIE, authCookieOptions } from "@/shared/lib/auth/session";
import type { AuthMode } from "@/shared/lib/auth/types";

function isAuthMode(value: unknown): value is AuthMode {
  return value === "user" || value === "dev";
}

export async function POST(request: Request) {
  let session;
  try {
    session = await getServerSession();
  } catch (error) {
    if (error instanceof AuthConfigError) return authConfigErrorResponse(error);
    throw error;
  }

  if (!session) return NextResponse.json({ error: "Требуется вход" }, { status: 401 });
  if (session.role !== "dev") {
    return NextResponse.json({ error: "Переключение режима доступно только роли dev" }, { status: 403 });
  }

  let mode: unknown;
  try {
    const body = (await request.json()) as { mode?: unknown };
    mode = body?.mode;
  } catch {
    return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 });
  }

  if (!isAuthMode(mode)) {
    return NextResponse.json({ error: "Допустимые режимы: user, dev" }, { status: 400 });
  }

  const response = NextResponse.json({
    mode,
    redirectTo: mode === "dev" ? "/dev" : "/studio/stats",
  });
  response.cookies.set({
    name: MODE_COOKIE,
    value: mode,
    ...authCookieOptions(false),
  });
  return response;
}
