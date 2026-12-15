// Cleaned (G2) из БД: diff-блоки не хранятся — показываем промпты целиком (G1 → G2).
import { Badge } from "../common/Badge";

export function CleanedFromDbBlock({
  promptDraft,
  prompt,
}: {
  promptDraft: string | null;
  prompt: string | null;
}) {
  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center gap-1.5 px-4">
        <Badge tone={prompt ? "green" : "amber"}>{prompt ? "очищен" : "только G1"}</Badge>
        <span className="text-[11px] text-ink-3">diff-блоки в БД не хранятся — промпты целиком</span>
      </div>
      {promptDraft ? (
        <details className="mx-4 rounded-lg border border-line bg-surface-2/50">
          <summary className="cursor-pointer select-none px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-2">
            G1 · собранный промпт ({promptDraft.length.toLocaleString("ru-RU")} симв.)
          </summary>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap border-t border-line px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-2">
            {promptDraft}
          </pre>
        </details>
      ) : null}
      {prompt ? (
        <details className="mx-4 rounded-lg border border-line bg-surface-2/50">
          <summary className="cursor-pointer select-none px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-2">
            G2 · очищенный промпт ({prompt.length.toLocaleString("ru-RU")} симв.)
          </summary>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap border-t border-line px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-2">
            {prompt}
          </pre>
        </details>
      ) : null}
      {!promptDraft && !prompt ? (
        <p className="px-4 text-[11px] text-ink-3">Промпты не сохранены в БД для этого прогона.</p>
      ) : null}
    </div>
  );
}
