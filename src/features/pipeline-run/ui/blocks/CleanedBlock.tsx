// Блок 4: Cleaned (G2 v2). «Чисти смело», версия v2, maxTokens, diff-блоки (+/-) + %.
// ok=false → «откат к assembled». Полный промпт НЕ показываем.
import type { CleanedData } from "../../model/types";
import { formatPercent } from "../../config";
import { Badge } from "../common/Badge";
import { DiffView } from "../common/DiffView";

export function CleanedBlock({ data }: { data: CleanedData }) {
  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center gap-1.5 px-4">
        <Badge tone={data.ok ? "green" : "amber"}>{data.ok ? "ok" : "откат к assembled"}</Badge>
        <Badge tone="violet">v{data.version ?? "—"}</Badge>
        <Badge tone="neutral">maxTokens {data.maxTokens}</Badge>
        {data.ok ? <Badge tone="blue">потеря {formatPercent(data.percent)}</Badge> : null}
        <span className="font-display text-[11px] italic text-ink-3">«чисти смело»</span>
      </div>
      <DiffView blocks={data.blocks} ok={data.ok} />
      <div className="px-4 text-[11px] text-ink-3">Полный промпт не показываем — только изменения + метаданные.</div>
    </div>
  );
}
