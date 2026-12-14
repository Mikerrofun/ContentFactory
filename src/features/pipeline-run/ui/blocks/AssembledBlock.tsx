// Блок 3: Assembled (G1). Список промпт-файлов (имя + версия). Полный промпт НЕ показываем.
import { FileText } from "lucide-react";
import type { AssembledData } from "../../model/types";
import { Badge } from "../common/Badge";

export function AssembledBlock({ data }: { data: AssembledData }) {
  return (
    <div className="space-y-2 py-3">
      <div className="flex items-center gap-1.5 px-4 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
        <FileText size={12} strokeWidth={2} aria-hidden="true" />
        промпт-файлы ({data.promptFiles.length})
      </div>
      <div className="flex flex-wrap gap-1.5 px-4">
        {data.promptFiles.length === 0 ? (
          <span className="text-xs text-ink-3">Нет файлов в БД.</span>
        ) : (
          data.promptFiles.map((f) => (
            <Badge key={f.name} tone="blue">
              {f.name} <span className="text-info/60">v{f.version}</span>
            </Badge>
          ))
        )}
      </div>
      <div className="px-4 text-[11px] text-ink-3">Полный промпт не показываем (большой контекст).</div>
    </div>
  );
}
