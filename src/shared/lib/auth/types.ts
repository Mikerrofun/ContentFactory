// Общие для клиента и сервера типы авторизации (без серверных импортов,
// чтобы файл можно было безопасно использовать в клиентских компонентах).

export type AuthRole = "user" | "dev";
export type AuthMode = AuthRole;

export interface SessionPayload {
  role: AuthRole;
  exp: number;
}

export interface AuthSession {
  role: AuthRole;
  mode: AuthMode;
}
