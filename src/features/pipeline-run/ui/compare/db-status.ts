// Метаданные статуса прогона из БД (RunStatus: pending/retrieved/evaluated/generated/failed).
// Общее для пикера и карточки сравнения.
export interface DbStatusMeta {
  label: string;
  tone: "green" | "red" | "amber";
  dot: string;
}

export function dbStatusMeta(status: string): DbStatusMeta {
  if (status === "generated") return { label: "готово", tone: "green", dot: "bg-success" };
  if (status === "failed") return { label: "ошибка", tone: "red", dot: "bg-error" };
  return { label: "не завершён", tone: "amber", dot: "bg-warning" };
}

export function formatDurationMs(ms: number | null | undefined): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)} мс`;
  const totalSec = ms / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(totalSec < 10 ? 1 : 0)} с`;
  const min = Math.floor(totalSec / 60);
  const sec = Math.round(totalSec % 60);
  return `${min} мин ${sec.toString().padStart(2, "0")} с`;
}

export function formatRunDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
