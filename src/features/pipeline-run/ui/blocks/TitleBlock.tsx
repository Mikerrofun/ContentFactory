// Блок 7: Title (G6). 1 заголовок + модель + файлы (имя + версия).
import type { TitleData } from "../../model/types";
import { Badge } from "../common/Badge";

export function TitleBlock({ data }: { data: TitleData }) {
  return (
    <div className="space-y-3 py-3">
      <div className="px-4">
        <div className="text-[11px] uppercase tracking-wide text-slate-600">заголовок</div>
        <div className="mt-1 text-lg font-semibold text-slate-100">{data.title}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2 px-4">
        <Badge tone="blue">{data.model}</Badge>
        {data.files.map((f) => (
          <Badge key={f.name} tone="neutral">
            {f.name} <span className="text-slate-500">v{f.version}</span>
          </Badge>
        ))}
      </div>
    </div>
  );
}