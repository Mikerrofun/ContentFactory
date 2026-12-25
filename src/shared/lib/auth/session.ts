// Подписанная HttpOnly cookie-сессия без БД и JWT: payload + HMAC-SHA256.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { AuthRole, AuthMode, SessionPayload } from "./types";

export const SESSION_COOKIE = "cf_session";
export const MODE_COOKIE = "cf_mode";

// Строго 30 дней для обеих cookie (cf_session и cf_mode).
export const AUTH_COOKIE_MAX_AGE = 2_592_000;

export function createSessionToken(role: AuthRole, secret: string, nowMs: number = Date.now()): string {
  const payload: SessionPayload = {
    role,
    exp: Math.floor(nowMs / 1000) + AUTH_COOKIE_MAX_AGE,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${encoded}.${sign(encoded, secret)}`;
}

export function verifySessionToken(
  token: string | undefined | null,
  secret: string,
  nowMs: number = Date.now(),
): SessionPayload | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;

  const encoded = token.slice(0, dot);
  const signature = Buffer.from(token.slice(dot + 1), "base64url");
  const expected = Buffer.from(sign(encoded, secret), "base64url");
  if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const { role, exp } = parsed as { role?: unknown; exp?: unknown };
    if (role !== "user" && role !== "dev") return null;
    if (typeof exp !== "number" || !Number.isFinite(exp)) return null;
    if (exp * 1000 <= nowMs) return null;
    return { role, exp };
  } catch {
    return null;
  }
}

export function resolveMode(rawMode: string | undefined | null, role: AuthRole): AuthMode {
  return rawMode === "dev" && role === "dev" ? "dev" : "user";
}

// В production — SameSite=Lax; в development preview приложение открывается в
// iframe, поэтому там нужна кросс-сайтовая cookie (None + Secure).
export function authCookieOptions(httpOnly: boolean) {
  const isProduction = process.env.NODE_ENV === "production";
  return {
    httpOnly,
    sameSite: isProduction ? ("lax" as const) : ("none" as const),
    secure: true,
    path: "/",
    maxAge: AUTH_COOKIE_MAX_AGE,
  };
}

function sign(encodedPayload: string, secret: string): string {
  return createHmac("sha256", secret).update(encodedPayload, "utf8").digest("base64url");
}
