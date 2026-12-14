// Блок 8: Validation (главный аналитик, Shadow). Паспорт — evidence, не вердикт:
// score здесь нет по построению. Паспорт приезжает GET'ом из ValidationRun.
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import type { PassportView, ValidationData } from "../../model/types";
import { formatCost } from "../../config";
import { Badge } from "../common/Badge";
import { KVTable } from "../common/KVTable";
import { ValidationChecksBlock } from "./ValidationChecksBlock";

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <details open className="group px-4">
      <summary className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-ink-2 transition-colors hover:text-ink">
        <ChevronRight size={12} strokeWidth={2} className="chev" aria-hidden="true" />
        {title}
        {typeof count === "number" ? (
          <span className="rounded-md bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-ink-3">
            {count}
          </span>
        ) : null}
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="text-xs text-ink-3">{text}</div>;
}

function Quote({ children }: { children: ReactNode }) {
  return <span className="font-display italic text-ink">«{children}»</span>;
}

// Абзацы в паспорте 1-based (префиксы [P1]…), остальные реестры — 0-based paragraphIndex.
function pLabel(index: number): string {
  return `P${index + 1}`;
}

function PassportBody({ passport }: { passport: PassportView }) {
  const m = passport.metrics;
  const metricRows = [
    { key: "textLen", value: m.textLen },
    { key: "paragraphCount", value: m.paragraphCount },
    { key: "avgSentenceWords", value: m.avgSentenceWords.toFixed(1) },
    { key: "longSentenceShare", value: `${Math.round(m.longSentenceShare * 100)}%` },
    { key: "dashDensity /1000", value: m.dashDensity.toFixed(2) },
    { key: "anti", value: m.antiCount },
    { key: "bio", value: m.bioCount },
    { key: "emotional", value: m.emotionalCount },
    { key: "fearClosed", value: m.fearClosedCount },
  ];

  return (
    <div className="space-y-3">
      {passport.summary ? (
        <div className="px-4 text-xs leading-relaxed text-ink-2">{passport.summary}</div>
      ) : null}

      <Section title="метрики (код)" count={metricRows.length}>
        <div className="overflow-hidden rounded-xl border border-line">
          <KVTable rows={metricRows} />
        </div>
        {m.fearClosed.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {m.fearClosed.map((label) => (
              <Badge key={label} tone="amber">
                fear: {label}
              </Badge>
            ))}
          </div>
        ) : null}
        <div className="mt-1.5 text-[11px] text-ink-3">
          Счётчики — разные найденные метки (distinct, кап 20/ключ); считает код, не модель.
        </div>
      </Section>

      <Section title="абзацы" count={passport.paragraphs.length}>
        {passport.paragraphs.length === 0 ? (
          <Empty text="нет абзацев" />
        ) : (
          <div className="space-y-1">
            {passport.paragraphs.map((p) => (
              <div key={p.index} className="flex flex-wrap items-baseline gap-2 text-xs">
                <Badge tone="blue">P{p.index}</Badge>
                <span className="text-ink">{p.function || "—"}</span>
                <span className="tabular-nums text-ink-3">{p.chars} симв.</span>
                {p.linkToNeighbor ? <span className="text-ink-2">→ {p.linkToNeighbor}</span> : null}
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="утверждения" count={passport.claims.length}>
        {passport.claims.length === 0 ? (
          <Empty text="нет утверждений" />
        ) : (
          <div className="space-y-1.5">
            {passport.claims.map((c) => (
              <div key={c.id} className="text-xs leading-relaxed">
                <Badge tone="neutral">{c.id}</Badge>{" "}
                <Badge tone="violet">{c.type}</Badge>{" "}
                <span className="text-ink-2">{c.text}</span>{" "}
                <span className="text-ink-3">
                  ({pLabel(c.paragraphIndex)}) <Quote>{c.quote}</Quote>
                </span>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="числа, даты, имена" count={passport.numbers.length}>
        {passport.numbers.length === 0 ? (
          <Empty text="нет чисел" />
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {passport.numbers.map((n, i) => (
              <div key={`${n.value}-${i}`} className="flex flex-wrap items-baseline gap-x-2 text-xs">
                <Badge tone="neutral">{n.kind}: {n.value}</Badge>
                <span className="text-ink-3">({pLabel(n.paragraphIndex)})</span>
                <Quote>{n.quote}</Quote>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="время и причинность" count={passport.timeline.length}>
        {passport.timeline.length === 0 ? (
          <Empty text="нет временных маркеров" />
        ) : (
          <div className="space-y-1.5">
            {passport.timeline.map((t, i) => (
              <div key={i} className="text-xs leading-relaxed">
                <Badge tone="blue">{t.kind}</Badge>{" "}
                <span className="text-ink-3">({pLabel(t.paragraphIndex)})</span>{" "}
                {t.quotes.map((q, j) => (
                  <span key={j}>
                    {j > 0 ? " → " : ""}
                    <Quote>{q}</Quote>
                  </span>
                ))}
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="повторы" count={passport.repetitions.length}>
        {passport.repetitions.length === 0 ? (
          <Empty text="нет повторов" />
        ) : (
          <div className="space-y-1.5">
            {passport.repetitions.map((r, i) => (
              <div key={i} className="text-xs leading-relaxed">
                <Badge tone="amber">{r.kind}</Badge>{" "}
                <span className="text-ink-3">({r.paragraphIndexes.map(pLabel).join(", ")})</span>{" "}
                {r.quotes.map((q, j) => (
                  <span key={j}>
                    {j > 0 ? " · " : ""}
                    <Quote>{q}</Quote>
                  </span>
                ))}
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section
        title="переходы"
        count={passport.transitions.openings.length + passport.transitions.finale.length}
      >
        {passport.transitions.openings.length === 0 && passport.transitions.finale.length === 0 ? (
          <Empty text="нет переходов" />
        ) : (
          <div className="space-y-1 text-xs leading-relaxed">
            {passport.transitions.openings.map((q, i) => (
              <div key={`o-${i}`}>
                <Badge tone="neutral">открытие</Badge> <Quote>{q}</Quote>
              </div>
            ))}
            {passport.transitions.finale.map((q, i) => (
              <div key={`f-${i}`}>
                <Badge tone="neutral">финал</Badge> <Quote>{q}</Quote>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="наблюдения голоса" count={passport.voiceObservations.length}>
        {passport.voiceObservations.length === 0 ? (
          <Empty text="нет наблюдений" />
        ) : (
          <div className="space-y-1.5">
            {passport.voiceObservations.map((v, i) => (
              <div key={i} className="text-xs leading-relaxed">
                <Badge tone="violet">{v.tag}</Badge>{" "}
                <span className="text-ink-3">({pLabel(v.paragraphIndex)})</span> <Quote>{v.quote}</Quote>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="подозрительные места" count={passport.suspicious.length}>
        {passport.suspicious.length === 0 ? (
          <Empty text="нет подозрительных мест" />
        ) : (
          <div className="space-y-1.5">
            {passport.suspicious.map((s, i) => (
              <div key={i} className="text-xs leading-relaxed">
                <span className="text-ink-3">({pLabel(s.paragraphIndex)})</span>{" "}
                <Quote>{s.quote}</Quote>
                <div className="mt-0.5 text-ink-2">{s.reason}</div>
              </div>
            ))}
          </div>
        )}
      </Section>

      {passport.title ? (
        <Section title="заголовок">
          <div className="text-xs leading-relaxed">
            <Quote>{passport.title.quote}</Quote>
            {passport.title.observations.map((o, i) => (
              <div key={i} className="mt-0.5 text-ink-2">
                {o}
              </div>
            ))}
          </div>
        </Section>
      ) : null}
    </div>
  );
}

export function ValidationBlock({
  data,
  totalCost,
}: {
  data: ValidationData;
  totalCost?: number;
}) {
  const checks = data.checks ?? [];
  const hasCostBreakdown =
    data.cost != null && checks.every((check) => check.cost != null);
  const breakdownTotal = hasCostBreakdown
    ? data.cost! + checks.reduce((sum, check) => sum + (check.cost ?? 0), 0)
    : undefined;
  const validationTotal = totalCost ?? breakdownTotal;

  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4">
        <div className="flex flex-wrap items-center gap-2">
          {data.verdict ? (
            <Badge tone={data.verdict === "pass" ? "green" : data.verdict === "warn" ? "amber" : "red"} className="text-[12px] font-semibold">
              итог: {data.verdict}
            </Badge>
          ) : null}
          <span className="text-xs text-ink-3">аналитик и отдельные проверки</span>
        </div>
        <div className="text-xs text-ink-2">
          Итого Validation:{" "}
          <span className="font-semibold tabular-nums text-primary">{formatCost(validationTotal)}</span>
        </div>
      </div>

      <details className="group mx-4 overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
        <summary className="cursor-pointer px-4 py-3 transition-colors hover:bg-primary-softer/50">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <ChevronRight size={14} strokeWidth={2} className="chev shrink-0 text-ink-3" aria-hidden="true" />
              <span className="text-sm font-semibold text-ink">Аналитик · паспорт текста</span>
            </div>
            <span className="shrink-0 text-xs tabular-nums text-ink-2">цена: {formatCost(data.cost)}</span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-[11px] text-ink-3">
            {data.model ? (
              <Badge tone="blue">модель: {data.model}</Badge>
            ) : (
              <Badge tone="neutral">модель не указана</Badge>
            )}
            <span>паспорт — разбор, не вердикт</span>
            {data.promptVersion ? <span>промпт v{data.promptVersion}</span> : null}
            {data.round != null ? <span>round {data.round}</span> : null}
          </div>
        </summary>

        <div className="space-y-3 border-t border-line py-3">
          {data.error ? (
            <div className="px-4">
              <Badge tone="red">ошибка аналитика: {data.error}</Badge>
              <div className="mt-1 text-[11px] text-ink-3">
                Shadow: пост сохранён как после G7, прогон продолжился до Final.
              </div>
            </div>
          ) : null}

          {data.passport ? (
            <PassportBody passport={data.passport} />
          ) : data.fetchState === "loading" ? (
            <div className="px-4 text-xs text-ink-3">загружаю полный паспорт из ValidationRun…</div>
          ) : data.fetchState === "error" ? (
            <div className="px-4 text-xs text-ink-3">
              Паспорт не пришёл из БД{data.fetchError ? `: ${data.fetchError}` : ""}. Он записан в
              ValidationRun — перезапусти прогон, чтобы подтянуть.
            </div>
          ) : data.hasPassport ? (
            <div className="px-4 text-xs text-ink-3">идёт загрузка полного паспорта…</div>
          ) : (
            <div className="px-4 text-xs text-ink-3">паспорт не создан</div>
          )}
        </div>
      </details>

      <ValidationChecksBlock checks={checks} verdict={data.verdict} />
    </div>
  );
}
