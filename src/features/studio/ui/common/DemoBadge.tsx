import { FlaskConical } from "lucide-react";
import { cn } from "@/shared/lib/utils";

// Пометка «Демо-данные»: на Этапе 1 все 3 вкладки User Studio работают на статике.
export function DemoBadge({ className }: { className?: string }) {
  return (
    <span
      title="Статичные мок-данные для предпросмотра интерфейса. Подключение к БД и API — на следующих этапах."
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-warning/30 bg-warning-soft px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-warning",
        className,
      )}
    >
      <FlaskConical size={12} strokeWidth={2} aria-hidden="true" />
      Демо-данные
    </span>
  );
}
