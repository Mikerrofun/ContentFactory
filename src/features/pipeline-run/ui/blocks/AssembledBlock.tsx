// Блок 3: Assembled (G1). Список промпт-файлов (имя + версия). Полный промпт НЕ показываем.
import type { AssembledData } from "../../model/types";
import { Badge } from "../common/Badge";

export function AssembledBlock({ data }: { data: AssembledData }) {
  return (
    <div className="space-y-2 py-3">
      <div className="px-4 text-[11px] uppercase tracking-wide text-slate-600">
        промпт-файлы ({data.promptFiles.length})
      </div>
      <div className="flex flex-wrap gap-1.5 px-4">
        {data.promptFiles.length === 0 ? (
          <span className="text-xs text-slate-500">Нет файлов в БД.</span>
        ) : (
          data.promptFiles.map((f) => (
            <Badge key={f.name} tone="blue">
              {f.name} <span className="text-blue-500/70">v{f.version}</span>
            </Badge>
          ))
        )}
      </div>
      <div className="px-4 text-[11px] text-slate-600">Полный промпт не показываем (большой контекст).</div>
    </div>
  );
}