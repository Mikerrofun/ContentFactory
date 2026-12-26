// HTTP-хелперы auth-роутов: единый ответ при ошибке конфигурации и IP для rate-limit.
import { AuthConfigError } from "./config";

export function authConfigErrorResponse(error: unknown): Response {
  const message =
    error instanceof AuthConfigError ? error.message : "Авторизация не настроена: проверьте переменные окружения.";
  return Response.json({ error: message, code: "auth_not_configured" }, { status: 503 });
}

export function getClientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return request.headers.get("x-real-ip")?.trim() || "local";
}
