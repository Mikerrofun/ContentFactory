"use client";
// SWR-хук текущей сессии: роль и активный режим (для мини-профиля).
import useSWR from "swr";
import { fetchSession } from "../api/auth-client";

export const SESSION_KEY = "/api/auth/session";

export function useSession() {
  return useSWR(SESSION_KEY, fetchSession, { shouldRetryOnError: false });
}
