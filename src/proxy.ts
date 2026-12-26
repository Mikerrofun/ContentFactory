// Граница авторизации (Next.js 16 proxy, Node.js runtime): закрывает страницы и API,
// разводит роли user/dev по контурам и запоминает последний режим в cookie cf_mode.
import { NextResponse, type NextRequest } from "next/server";
import { AuthConfigError, getAuthConfig } from "@/shared/lib/auth/config";
import { MODE_COOKIE, SESSION_COOKIE, resolveMode, verifySessionToken } from "@/shared/lib/auth/session";

const LOGIN_PATH = "/login";
const STUDIO_HOME = "/studio/stats";
const DEV_HOME = "/dev";

const OPEN_AUTH_API = new Set(["/api/auth/login", "/api/auth/logout"]);

const DEV_API_PREFIXES = [
  "/api/pipeline",
  "/api/runs",
  "/api/anchors",
  "/api/validation",
  "/api/regeneration",
  "/api/punctuation",
  "/api/compare",
  "/api/summarize",
];

function isDevPage(pathname: string): boolean {
  return pathname === DEV_HOME || pathname.startsWith(`${DEV_HOME}/`);
}

function isDevApi(pathname: string): boolean {
  return DEV_API_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function redirectToLogin(request: NextRequest, reason?: "config"): NextResponse {
  const url = new URL(LOGIN_PATH, request.url);
  if (reason) url.searchParams.set("error", reason);
  return NextResponse.redirect(url);
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (OPEN_AUTH_API.has(pathname)) return NextResponse.next();

  let config;
  try {
    config = getAuthConfig();
  } catch (error) {
    const message = error instanceof AuthConfigError ? error.message : "Авторизация не настроена";
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: message, code: "auth_not_configured" }, { status: 503 });
    }
    // Страница входа сама показывает ошибку конфигурации — не зацикливаем редирект.
    if (pathname === LOGIN_PATH) return NextResponse.next();
    return redirectToLogin(request, "config");
  }

  const session = verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value, config.sessionSecret);

  if (!session) {
    if (pathname === LOGIN_PATH) return NextResponse.next();
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Требуется вход" }, { status: 401 });
    }
    return redirectToLogin(request);
  }

  const mode = resolveMode(request.cookies.get(MODE_COOKIE)?.value, session.role);

  if (pathname === LOGIN_PATH || pathname === "/") {
    return NextResponse.redirect(new URL(mode === "dev" ? DEV_HOME : STUDIO_HOME, request.url));
  }

  if (session.role === "user") {
    if (isDevPage(pathname)) return NextResponse.redirect(new URL(STUDIO_HOME, request.url));
    if (isDevApi(pathname)) return NextResponse.json({ error: "Доступ только для роли dev" }, { status: 403 });
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next|__nextjs|favicon.ico|.*\\.(?:png|jpe?g|gif|svg|ico|webp|woff2?|ttf|otf|css|js|map)$).*)"],
};
