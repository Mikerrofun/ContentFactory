// Рендер сохранённых AI-разборов (cf.compare.v1) + side-by-side карточек из БД
// в скрытый контейнер — для статичного снапшота. React здесь нужен только на
// этапе сборки файла: результат клонируется в HTML, дальше работает статика.
// При недоступной БД разбор всё равно встраивается, карточки заменяются заглушкой.
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { fetchRunFromDb } from "../api/runs";
import { runFromDbToCompare, type CompareRun, type RunFromDb } from "../model/from-db";
import {
  getSnapshot as getCompareSnapshot,
  hydrateFromStorage as hydrateCompares,
  listSavedCompares,
  type SavedCompare,
} from "../model/compare-store";
import { CompareRunCard } from "../ui/compare/CompareRunCard";
import { formatRunDate } from "../ui/compare/db-status";

// Кап ожидания БД на пару прогонов: при здоровой БД ответ < 1 с, при недоступной
// не держим скачивание снапшота дольше этого.
const DB_TIMEOUT_MS = 15_000;

export interface SnapshotComparesResult {
  // Готовые radio-инпуты + таббар + панели (siblings — для CSS-переключения).
  html: string;
  count: number;
  // Динамические правила вида #snap-compare-N:checked ~ .snap-compare-panel-N.
  css: string;
}

interface CompareEntry {
  entry: SavedCompare;
  a: CompareRun | null;
  b: CompareRun | null;
  aError: string | null;
  bError: string | null;
}

function escapeHtml(text: string): string {
  const map: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  return text.replace(/[&<>"]/g, (ch) => map[ch] ?? ch);
}

function shortReason(reason: unknown): string {
  const msg = reason instanceof Error ? reason.message : String(reason);
  const oneLine = msg.replace(/\s+/g, " ").trim();
  return oneLine.length > 140 ? `${oneLine.slice(0, 140)}…` : oneLine;
}

function MissingRun({ id, label, reason }: { id: string; label: "A" | "B"; reason: string | null }) {
  return (
    <div className="snap-missing">
      <span className="snap-compare-badge">{label}</span>
      <p className="snap-missing-id">{id}</p>
      <p className="snap-missing-text">
        Не удалось загрузить прогон из БД{reason ? `: ${reason}` : ""}. AI-разбор выше сохранён локально и доступен без БД.
      </p>
    </div>
  );
}

function SnapshotComparePanel({ item, index }: { item: CompareEntry; index: number }) {
  const { entry, a, b, aError, bError } = item;
  const dateStr = entry.savedAt ? formatRunDate(entry.savedAt) : "без даты";
  return (
    <div className={`snap-compare-panel snap-compare-panel-${index}`} role="tabpanel">
      <div className="snap-compare-head">
        <div className="snap-compare-ids">
          <span className="snap-compare-badge">A</span>
          <code className="snap-compare-id">{entry.aId}</code>
          <span aria-hidden="true" className="snap-compare-arrow">↔</span>
          <span className="snap-compare-badge">B</span>
          <code className="snap-compare-id">{entry.bId}</code>
        </div>
        <p className="snap-compare-meta">{dateStr} · {entry.model}</p>
      </div>

      <section className="snap-ai" aria-label="AI-разбор сравнения">
        <h3 className="snap-ai-title">AI-разбор · {entry.model}</h3>
        <div className="snap-ai-text">{entry.text}</div>
        <p className="snap-ai-foot">
          Сохранено локально · {dateStr} · {entry.model} · разбор носит рекомендательный характер
        </p>
      </section>

      <div className="snap-sidebyside">
        {a ? <CompareRunCard run={a} label="A" expandAll /> : <MissingRun id={entry.aId} label="A" reason={aError} />}
        {b ? <CompareRunCard run={b} label="B" expandAll /> : <MissingRun id={entry.bId} label="B" reason={bError} />}
      </div>
    </div>
  );
}

export async function renderComparesForSnapshot(): Promise<SnapshotComparesResult> {
  hydrateCompares();
  const saved = listSavedCompares(getCompareSnapshot());
  if (saved.length === 0) return { html: "", count: 0, css: "" };

  // Данные прогонов — из БД; при недоступности встраиваем только разбор.
  // Один битый прогон не должен ронять весь снапшот — деградируем по сторонам.
  const entries: CompareEntry[] = await Promise.all(
    saved.map(async (entry) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), DB_TIMEOUT_MS);
      const [aRes, bRes] = await Promise.allSettled([
        fetchRunFromDb(entry.aId, { signal: ctrl.signal }),
        fetchRunFromDb(entry.bId, { signal: ctrl.signal }),
      ]);
      clearTimeout(timer);
      const mapSide = (r: PromiseSettledResult<RunFromDb>): { run: CompareRun | null; error: string | null } => {
        if (r.status === "rejected") return { run: null, error: shortReason(r.reason) };
        try {
          return { run: runFromDbToCompare(r.value), error: null };
        } catch (e) {
          console.error("[pipeline-run] снапшот: прогон не смаппился:", e);
          return { run: null, error: "не удалось разобрать данные прогона" };
        }
      };
      const aSide = mapSide(aRes);
      const bSide = mapSide(bRes);
      return { entry, a: aSide.run, b: bSide.run, aError: aSide.error, bError: bSide.error };
    }),
  );

  // Панели рендерим React'ом (карточки — те же компоненты, что в /compare),
  // инпуты и таббар — сырым HTML: так первый radio гарантированно checked.
  const container = document.createElement("div");
  container.setAttribute("aria-hidden", "true");
  container.style.cssText = "position:fixed;left:-10000px;top:0;width:1600px;pointer-events:none;";
  document.body.appendChild(container);
  const root = createRoot(container);
  flushSync(() => {
    root.render(
      <>
        {entries.map((item, i) => (
          <SnapshotComparePanel key={`${item.entry.aId}::${item.entry.bId}`} item={item} index={i} />
        ))}
      </>,
    );
  });
  const panelsHtml = container.innerHTML;
  root.unmount();
  container.remove();

  const inputsHtml = entries
    .map(
      (_, i) =>
        `<input class="snap-compare-input" type="radio" name="snap-compare" id="snap-compare-${i}"${i === 0 ? " checked" : ""}>`,
    )
    .join("");
  const tabbarHtml = `<div class="snap-compare-tabbar" role="tablist" aria-label="Сохранённые сравнения">${entries
    .map((item, i) => {
      const dateStr = item.entry.savedAt ? formatRunDate(item.entry.savedAt) : "без даты";
      return `<label class="snap-compare-tab" for="snap-compare-${i}" role="tab"><span class="snap-compare-tab-ids">${escapeHtml(item.entry.aId)} <span aria-hidden="true">↔</span> ${escapeHtml(item.entry.bId)}</span><span class="snap-compare-tab-meta">${escapeHtml(dateStr)}</span></label>`;
    })
    .join("")}</div>`;

  const css = entries
    .map(
      (_, i) =>
        `#snap-compare-${i}:checked ~ .snap-compare-panel-${i} { display: block; }\n` +
        `#snap-compare-${i}:checked ~ .snap-compare-tabbar .snap-compare-tab[for="snap-compare-${i}"] { border-color: var(--primary); background: var(--primary-soft); }`,
    )
    .join("\n");

  return { html: `${inputsHtml}${tabbarHtml}${panelsHtml}`, count: entries.length, css };
}
