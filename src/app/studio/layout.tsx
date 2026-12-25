import type { Metadata } from "next";
import type { ReactNode } from "react";
import { StudioShell } from "@/features/studio";

export const metadata: Metadata = {
  title: "User Studio",
  description: "Рабочий кабинет редакции ContentFactory: посты, статистика и самообучение",
};

export default function StudioLayout({ children }: { children: ReactNode }) {
  return <StudioShell>{children}</StudioShell>;
}
