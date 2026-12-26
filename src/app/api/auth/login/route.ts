// POST /api/auth/login — вход по паролю из .env: определяет роль, ставит подписанную
// сессию и запоминает режим (cf_mode) на 30 дней.
import { NextResponse } from "next/server";
import { getAuthConfig, resolveRole } from "@/shared/lib/auth/config";
import { authConfigErrorResponse, getClientKey } from "@/shared/lib/auth/http";
import { consumeLoginAttempt, resetLoginAttempts } from "@/shared/lib/auth/rate-limit";
import {
  MODE_COOKIE,
  SESSION_COOKIE,
  authCookieOptions,
  createSessionToken,
} from "@/shared/lib/auth/session";

const MAX_PASSWORD_LENGTH = 512;

export async function POST(request: Request) {
  let config;
  try {
    config = getAuthConfig();
  } catch (error) {
    return authConfigErrorResponse(error);
  }

  const clientKey = getClientKey(request);
  if (!consumeLoginAttempt(clientKey)) {
    return NextResponse.json(
      { error: "Слишком много попыток входа. Попробуйте снова через несколько минут." },
      { status: 429 },
    );
  }

  let password: unknown;
  try {
    const body = (await request.json()) as { password?: unknown };
    password = body?.password;
  } catch {
    return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 });
  }

  if (typeof password !== "string" || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
    return NextResponse.json({ error: "Введите пароль доступа" }, { status: 400 });
  }

  const role = resolveRole(password, config);
  if (!role) {
    return NextResponse.json({ error: "Неверный пароль" }, { status: 401 });
  }

  resetLoginAttempts(clientKey);

  const mode = role;
  const redirectTo = mode === "dev" ? "/dev" : "/studio/stats";
  const response = NextResponse.json({ role, mode, redirectTo });
  response.cookies.set({
    name: SESSION_COOKIE,
    value: createSessionToken(role, config.sessionSecret),
    ...authCookieOptions(true),
  });
  response.cookies.set({
    name: MODE_COOKIE,
    value: mode,
    ...authCookieOptions(false),
  });
  return response;
}
