// Блок этапа Regeneration: файлы/версии и мета слева, цена и статус справа,
// исходный и перегенерированный тексты в центре, кодовый поабзацный diff внизу.
import type {
  CheckerIssueSeverity,
  RegenerationData,
  RegenerationFixActionView,
  RegenerationParagraphDiffView,
  RegenerationStatus,
} from "../../model/types";
import { formatCost, formatPercent } from "../../config";
import { Badge } from "../common/Badge";

const STATUS_TONE: Record<RegenerationStatus, "green" | "neutral" | "red"> = {
  done: "green",
  skipped: "neutral",
  failed: "red",
};

const SEVERITY_TONE: Record<CheckerIssueSeverity, "red" | "amber" | "neutral"> = {
  high: "red",
  medium: "amber",
  low: "neutral",
};

const ACTION_TONE: Record<RegenerationFixActionView, "red" | "blue" | "green" | "neutral"> = {
  removed: "red",
  rewritten: "blue",
  corrected_from_bundle: "green",
  kept_low: "neutral",
};

function ParagraphDiffRow({ item }: { item: RegenerationParagraphDiffView }) {
  if (item.status === "unchanged") {
    return (
      <div className="rounded-lg border border-line/60 bg-surface-2/30 px-3 py-2 text-xs leading-relaxed text-ink-3">
        <span className="mr-2 font-mono text-[10px] uppercase">#{item.index} · без изменений</span>
        <span className="whitespace-pre-wrap break-words">{item.after ?? item.before}</span>
      </div>
    );
  }
  return (
    <div className="space-y-1.5 rounded-lg border border-line bg-surface px-3 py-2">
      <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-ink-3">
        <span className="font-mono">#{item.index}</span>
        <Badge tone={item.status === "modified" ? "amber" : item.status === "added" ? "green" : "red"}>
          {item.status}
        </Badge>
      </div>
      {item.before !== null ? (
        <div className="flex gap-2">
          <span
            aria-hidden="true"
            className="flex h-5 w-5 shrink-0 select-none items-center justify-center rounded bg-error-soft font-mono text-[11px] font-semibold text-error"
          >
            −
          </span>
          <pre className="min-w-0 flex-1 whitespace-pre-wrap break-words rounded-md bg-error-soft/60 px-2 py-1 font-mono text-[11px] leading-relaxed text-error">
            {item.before}
          </pre>
        </div>
      ) : null}
      {item.after !== null ? (
        <div className="flex gap-2">
          <span
            aria-hidden="true"
            className="flex h-5 w-5 shrink-0 select-none items-center justify-center rounded bg-success-soft font-mono text-[11px] font-semibold text-success"
          >
            +
          </span>
          <pre className="min-w-0 flex-1 whitespace-pre-wrap break-words rounded-md bg-success-soft/60 px-2 py-1 font-mono text-[11px] leading-relaxed text-success">
            {item.after}
          </pre>
        </div>
      ) : null}
    </div>
  );
}

function formatLenDeltaPercent(lenBefore: number, lenAfter: number): string | null {
  if (lenBefore <= 0) return null;
  const pct = ((lenAfter - lenBefore) / lenBefore) * 100;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(1)}%`;
}

export function RegenerationBlock({
  data,
  totalCost,
}: {
  data: RegenerationData;
  totalCost?: number;
}) {
  const usedFiles = data.diff?.usedFiles ?? [];
  const lenDelta = data.diff ? formatLenDeltaPercent(data.diff.lenBefore, data.diff.lenAfter) : null;
  const contextBadge =
    data.status === "skipped"
      ? null
      : data.usedFullBundle
        ? "полный бандл"
        : "только якорь";

  return (
    <div className="space-y-4 py-3">
      {/* Шапка: слева использованные файлы/версии, BEST-эталоны, режим, контекст и модель; справа цена и статус */}
      <div className="flex flex-wrap items-start justify-between gap-3 px-4">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {usedFiles.map((f) => (
            <Badge key={f.name} tone="violet">
              {f.name} v{f.version}
            </Badge>
          ))}
          {usedFiles.length === 0 && data.promptVersion ? (
            <Badge tone="violet">Regeneration_Prompt v{data.promptVersion}</Badge>
          ) : null}
          {data.bestExampleIds.map((id) => (
            <Badge key={id} tone="neutral">
              {id}
            </Badge>
          ))}
          {data.mode ? <Badge tone="blue">{data.mode}</Badge> : null}
          {contextBadge ? <Badge tone="neutral">{contextBadge}</Badge> : null}
          {data.model ? <Badge tone="blue">{data.model}</Badge> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs font-semibold tabular-nums text-primary">
            {formatCost(totalCost)}
          </span>
          <Badge tone={STATUS_TONE[data.status]}>{data.status}</Badge>
        </div>
      </div>

      {data.error ? (
        <div className="mx-4 rounded-lg border border-error/30 bg-error-soft/50 px-3 py-2 text-xs leading-relaxed text-error">
          {data.error}
        </div>
      ) : null}

      {data.fetchState === "loading" && !data.oldText ? (
        <div className="px-4 text-xs text-ink-3">загружаю запись RegenerationRun из БД…</div>
      ) : data.fetchState === "error" && !data.oldText ? (
        <div className="px-4 text-xs text-ink-3">
          Не удалось загрузить детали перегенерации{data.fetchError ? `: ${data.fetchError}` : ""}.
        </div>
      ) : null}

      {data.status === "skipped" ? (
        <div className="px-4 text-xs text-ink-3">
          Перегенерация пропущена: замечаний валидации нет, текст остался без изменений.
        </div>
      ) : null}

      {/* Основная часть: исходный (oldText) и перегенерированный (regeneratedText) тексты */}
      {data.oldText || data.regeneratedText ? (
        <div className="grid gap-3 px-4 @xl:grid-cols-2">
          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            <div className="border-b border-line bg-surface-2/60 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3">
              Исходный текст (G7)
            </div>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words px-3 py-2.5 font-display text-[13px] leading-relaxed text-ink">
              {data.oldText ?? "—"}
            </pre>
          </div>
          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            <div className="border-b border-line bg-primary-softer/70 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-primary">
              Перегенерированный текст
            </div>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words bg-primary-softer/25 px-3 py-2.5 font-display text-[13px] leading-relaxed text-ink">
              {data.regeneratedText ?? (data.status === "failed" ? "Перегенерация завершилась с ошибкой — прогон остановлен" : "—")}
            </pre>
          </div>
        </div>
      ) : null}

      {/* Разбор правок (<fixes>) */}
      {data.fixes && data.fixes.length > 0 ? (
        <div className="space-y-2 border-t border-line px-4 pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">
              Разбор правок (&lt;fixes&gt;)
            </span>
            <span className="rounded-md bg-surface-2 px-2 py-0.5 text-[11px] tabular-nums text-ink-2">
              {data.fixes.length}
            </span>
          </div>
          <div className="space-y-1.5">
            {data.fixes.map((fix) => (
              <div
                key={fix.id}
                className="flex flex-wrap items-start gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs leading-relaxed"
              >
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[11px] font-semibold text-ink-2">{fix.id}</span>
                  <span className="font-mono text-[11px] text-ink-3">{fix.paragraph}</span>
                  <Badge tone={SEVERITY_TONE[fix.severity]}>{fix.severity}</Badge>
                  {fix.claimId ? <Badge tone="neutral">{fix.claimId}</Badge> : null}
                  <Badge tone={ACTION_TONE[fix.action]}>{fix.action}</Badge>
                </div>
                <span className="min-w-0 flex-1 break-words text-ink-2">{fix.note || "—"}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Внизу: кодовый diff (сводные счётчики + поабзацные изменения) */}
      {data.diff ? (
        <div className="space-y-2.5 border-t border-line px-4 pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">Diff</span>
            <span className="rounded-md bg-surface-2 px-2 py-0.5 text-[11px] tabular-nums text-ink-2">
              изменено абзацев: {data.diff.changedParagraphs} / {data.diff.totalParagraphs} ({formatPercent(data.diff.editRatio)})
            </span>
            {data.diff.wordEditRatio != null ? (
              <span className="rounded-md bg-surface-2 px-2 py-0.5 text-[11px] tabular-nums text-ink-2">
                изменено слов: {formatPercent(data.diff.wordEditRatio)}
              </span>
            ) : null}
            <span className="rounded-md bg-surface-2 px-2 py-0.5 text-[11px] tabular-nums text-ink-2">
              длина: {data.diff.lenBefore} → {data.diff.lenAfter}{lenDelta ? ` (${lenDelta})` : ""}
            </span>
            <span className="rounded-md bg-surface-2 px-2 py-0.5 text-[11px] tabular-nums text-ink-2">
              anti-маркеры: {data.diff.antiCountBefore} → {data.diff.antiCountAfter}
            </span>
          </div>
          <div className="space-y-2">
            {data.diff.paragraphs.map((item) => (
              <ParagraphDiffRow key={`${item.index}-${item.status}`} item={item} />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
