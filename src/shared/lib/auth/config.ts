// Конфигурация веб-авторизации. Единственное место, где читаются и проверяются
// USER_ACCESS_PASSWORD, DEV_ACCESS_PASSWORD и SESSION_SECRET.
// Намеренно не подключено к src/config/env.ts: CLI-скрипты (chunk, retrieve,
// generate, bot и др.) не должны требовать веб-пароли.
import { createHash, timingSafeEqual } from "node:crypto";
import type { AuthRole } from "./types";

export const AUTH_ENV_KEYS = ["USER_ACCESS_PASSWORD", "DEV_ACCESS_PASSWORD", "SESSION_SECRET"] as const;

const MIN_SESSION_SECRET_LENGTH = 32;

export class AuthConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigError";
  }
}

export interface AuthConfig {
  userPassword: string;
  devPassword: string;
  sessionSecret: string;
}

let cachedConfig: AuthConfig | null = null;

export function getAuthConfig(): AuthConfig {
  if (cachedConfig) return cachedConfig;

  const missing = AUTH_ENV_KEYS.filter((key) => (process.env[key] ?? "").trim().length === 0);
  if (missing.length > 0) {
    throw new AuthConfigError(
      `Не настроены переменные окружения авторизации: ${missing.join(", ")}. Добавьте их в переменные окружения проекта.`,
    );
  }

  const userPassword = (process.env.USER_ACCESS_PASSWORD ?? "").trim();
  const devPassword = (process.env.DEV_ACCESS_PASSWORD ?? "").trim();
  const sessionSecret = (process.env.SESSION_SECRET ?? "").trim();

  if (sessionSecret.length < MIN_SESSION_SECRET_LENGTH) {
    throw new AuthConfigError(
      `SESSION_SECRET слишком короткий: нужно не менее ${MIN_SESSION_SECRET_LENGTH} символов (например, openssl rand -base64 32).`,
    );
  }

  if (userPassword === devPassword) {
    throw new AuthConfigError("DEV_ACCESS_PASSWORD и USER_ACCESS_PASSWORD должны различаться — иначе роль не определить.");
  }

  cachedConfig = { userPassword, devPassword, sessionSecret };
  return cachedConfig;
}

// Сравнение через SHA-256-дайджесты: timingSafeEqual требует одинаковой длины,
// а хэши всегда одной длины и не выдают длину пароля по времени ответа.
function safeCompare(a: string, b: string): boolean {
  const digestA = createHash("sha256").update(a, "utf8").digest();
  const digestB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(digestA, digestB);
}

export function resolveRole(password: string, config: AuthConfig): AuthRole | null {
  // Обе проверки выполняются всегда, без раннего выхода.
  const matchesDev = safeCompare(password, config.devPassword);
  const matchesUser = safeCompare(password, config.userPassword);
  if (matchesDev) return "dev";
  if (matchesUser) return "user";
  return null;
}
