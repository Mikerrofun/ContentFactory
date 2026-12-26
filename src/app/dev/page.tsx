import type { Metadata } from "next";
import { Dashboard } from "@/features/pipeline-run";

export const metadata: Metadata = {
  title: "Dev Workbench",
  description: "Живой стрим шагов пайплайна генерации и проверки текстов (SSE)",
};

export default function DevWorkbenchPage() {
  return (
    <main className="min-h-screen bg-background text-ink">
      <Dashboard />
    </main>
  );
}
