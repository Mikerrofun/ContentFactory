// POST /api/auth/logout — очищает сессию; cf_mode сохраняется, чтобы dev вернулся
// в свой последний контур после повторного входа.
import { NextResponse } from "next/server";
import { SESSION_COOKIE, authCookieOptions } from "@/shared/lib/auth/session";

export async function POST() {
  const response = NextResponse.json({ ok: true, redirectTo: "/login" });
  response.cookies.set({
    name: SESSION_COOKIE,
    value: "",
    ...authCookieOptions(true),
    maxAge: 0,
  });
  return response;
}
