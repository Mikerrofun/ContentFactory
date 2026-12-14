// Блок 8: Validation (главный аналитик, Shadow). Паспорт — evidence, не вердикт:
// score здесь нет по построению. Паспорт приезжает GET'ом из ValidationRun.
import type { ReactNode } from "react";
import type { PassportView, ValidationData } from "../../model/types";
import { formatCost } from "../../config";
import { Badge } from "../common/Badge";
import { KVTable } from "../common/KVTable";
import { ValidationChecksBlock } from "./ValidationChecksBlock";

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <details open className="px-4">
      <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">
        {title}
        {typeof count === "number" ? <span className="text-slate-600"> · {count}</span> : null}
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="text-xs text-slate-600">{text}</div>;
}

function Quote({ children }: { children: ReactNode }) {
  return <span className="text-slate-300">«{children}»</span>;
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
        <div className="px-4 text-xs leading-relaxed text-slate-300">{passport.summary}</div>
      ) : null}

      <Section title="метрики (код)" count={metricRows.length}>
        <div className="rounded-lg border border-slate-800">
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
        <div className="mt-1 text-[11px] text-slate-600">
          Счётчики — разные найденные метки (distinct, кап 20/ключ); считает код, не модель.
        </div>
      </Section>

      <Section title="абзацы" count={passport.paragraphs.length}>
        {passport.paragraphs.length === 0 ? (
          <Empty text="нет абзацев" />
        ) : (
          <div className="space-y-1">
            {passport.paragraphs.map((p) => (
              <div key={p.index} className="flex items-baseline gap-2 text-xs">
                <Badge tone="blue">P{p.index}</Badge>
                <span className="text-slate-200">{p.function || "—"}</span>
                <span className="text-slate-500">{p.chars} симв.</span>
                {p.linkToNeighbor ? <span className="text-slate-400">→ {p.linkToNeighbor}</span> : null}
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
              <div key={c.id} className="text-xs">
                <Badge tone="neutral">{c.id}</Badge>{" "}
                <Badge tone="violet">{c.type}</Badge>{" "}
                <span className="text-slate-300">{c.text}</span>{" "}
                <span className="text-slate-500">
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
                <span className="text-slate-500">({pLabel(n.paragraphIndex)})</span>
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
              <div key={i} className="text-xs">
                <Badge tone="blue">{t.kind}</Badge>{" "}
                <span className="text-slate-500">({pLabel(t.paragraphIndex)})</span>{" "}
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
              <div key={i} className="text-xs">
                <Badge tone="amber">{r.kind}</Badge>{" "}
                <span className="text-slate-500">({r.paragraphIndexes.map(pLabel).join(", ")})</span>{" "}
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
          <div className="space-y-1 text-xs">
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
              <div key={i} className="text-xs">
                <Badge tone="violet">{v.tag}</Badge>{" "}
                <span className="text-slate-500">({pLabel(v.paragraphIndex)})</span> <Quote>{v.quote}</Quote>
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
              <div key={i} className="text-xs">
                <span className="text-slate-500">({pLabel(s.paragraphIndex)})</span>{" "}
                <Quote>{s.quote}</Quote>
                <div className="mt-0.5 text-slate-400">{s.reason}</div>
              </div>
            ))}
          </div>
        )}
      </Section>

      {passport.title ? (
        <Section title="заголовок">
          <div className="text-xs">
            <Quote>{passport.title.quote}</Quote>
            {passport.title.observations.map((o, i) => (
              <div key={i} className="mt-0.5 text-slate-400">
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
          {data.verdict ? <Badge tone={data.verdict === "pass" ? "green" : data.verdict === "warn" ? "amber" : "red"}>итог: {data.verdict}</Badge> : null}
          <span className="text-xs text-slate-500">аналитик и отдельные проверки</span>
        </div>
        <div className="text-xs text-slate-400">
          Итого Validation: <span className="font-mono text-emerald-300">{formatCost(validationTotal)}</span>
        </div>
      </div>

      <details className="mx-4 overflow-hidden rounded-xl border border-slate-800 bg-slate-950/40">
        <summary className="cursor-pointer px-4 py-3 hover:bg-slate-900/60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-slate-100">Аналитик · паспорт текста</span>
              {data.model ? (
                <Badge tone="blue">модель: {data.model}</Badge>
              ) : (
                <Badge tone="neutral">модель не указана</Badge>
              )}
            </div>
            <span className="font-mono text-xs text-slate-400">цена: {formatCost(data.cost)}</span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500">
            <span>паспорт — разбор, не вердикт</span>
            {data.promptVersion ? <span>промпт v{data.promptVersion}</span> : null}
            {data.round != null ? <span>round {data.round}</span> : null}
          </div>
        </summary>

        <div className="space-y-3 border-t border-slate-800 py-3">
          {data.error ? (
            <div className="px-4">
              <Badge tone="red">ошибка аналитика: {data.error}</Badge>
              <div className="mt-1 text-[11px] text-slate-600">
                Shadow: пост сохранён как после G7, прогон продолжился до Final.
              </div>
            </div>
          ) : null}

          {data.passport ? (
            <PassportBody passport={data.passport} />
          ) : data.fetchState === "loading" ? (
            <div className="px-4 text-xs text-slate-500">загружаю полный паспорт из ValidationRun…</div>
          ) : data.fetchState === "error" ? (
            <div className="px-4 text-xs text-slate-500">
              Паспорт не пришёл из БД{data.fetchError ? `: ${data.fetchError}` : ""}. Он записан в
              ValidationRun — перезапусти прогон, чтобы подтянуть.
            </div>
          ) : data.hasPassport ? (
            <div className="px-4 text-xs text-slate-500">идёт загрузка полного паспорта…</div>
          ) : (
            <div className="px-4 text-xs text-slate-500">паспорт не создан</div>
          )}
        </div>
      </details>

      <ValidationChecksBlock checks={checks} verdict={data.verdict} />
    </div>
  );
}


