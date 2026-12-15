import type { Metadata } from "next";
import { Suspense } from "react";
import { CompareView } from "@/features/pipeline-run/ui/compare/CompareView";

export const metadata: Metadata = {
  title: "Сравнение прогонов · ContentFactory",
  description: "Side-by-side сравнение двух прогонов пайплайна из БД с AI-разбором (GLM 5.3)",
};

export default function ComparePage() {
  return (
    <main className="min-h-screen bg-background text-ink">
      <Suspense
        fallback={
          <div className="flex min-h-screen items-center justify-center text-sm text-ink-3">
            Загрузка сравнения…
          </div>
        }
      >
        <CompareView />
      </Suspense>
    </main>
  );
}
