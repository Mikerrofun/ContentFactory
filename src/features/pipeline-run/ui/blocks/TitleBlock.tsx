// Блок Title: 1 заголовок + модель + файлы (имя + версия).
import type { TitleData } from "../../model/types";
import { Badge } from "../common/Badge";

export function TitleBlock({ data }: { data: TitleData }) {
  return (
    <div className="space-y-3 py-3">
      <div className="px-4">
        <div className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">заголовок</div>
        <div className="mt-1 font-display text-xl font-semibold leading-snug text-ink text-balance">
          {data.title}
        </div>
      </div>
      {data.model || data.files.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 px-4">
          {data.model ? <Badge tone="blue">{data.model}</Badge> : null}
          {data.files.map((f) => (
            <Badge key={f.name} tone="neutral">
              {f.name} <span className="text-ink-3">v{f.version}</span>
            </Badge>
          ))}
        </div>
      ) : null}
    </div>
  );
}
