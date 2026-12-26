import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginScreen } from "@/features/auth/ui/LoginScreen";

export const metadata: Metadata = {
  title: "Вход",
  description: "Вход в User Studio и Dev Workbench ContentFactory по паролю доступа",
};

export default function LoginPage() {
  // useSearchParams внутри LoginScreen требует Suspense-границы при пререндере.
  return (
    <Suspense fallback={null}>
      <LoginScreen />
    </Suspense>
  );
}
