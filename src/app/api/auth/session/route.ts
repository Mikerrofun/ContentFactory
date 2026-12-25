// GET /api/auth/session — кто вошёл и какой режим активен (для мини-профиля).
import { NextResponse } from "next/server";
import { AuthConfigError } from "@/shared/lib/auth/config";
import { authConfigErrorResponse } from "@/shared/lib/auth/http";
import { getServerSession } from "@/shared/lib/auth/server";

export async function GET() {
  let session;
  try {
    session = await getServerSession();
  } catch (error) {
    if (error instanceof AuthConfigError) return authConfigErrorResponse(error);
    throw error;
  }

  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }
  return NextResponse.json({ authenticated: true, role: session.role, mode: session.mode });
}
