// Статичный HTML-снапшот дашборда: клонируем уже отрендеренный DOM, инлайним CSS
// и шрифты → один самодостаточный файл. Удаление и генерация в снапшоте
// отсутствуют, шаги сворачиваются нативным <details>, а из интерактива остаётся
// только скачивание данных блока файлом (inline-скрипт DOWNLOAD_SCRIPT).
// Сравнения (cf.compare.v1) встраиваются отдельной вкладкой: AI-разбор +
// side-by-side карточки из БД; переключение — radio + CSS, без JS.
import { expandAll, getSnapshot, setExpanded } from "../model/store";
import { formatCost, pluralizeRu, runsWord, sumStepCosts } from "../config";
import { DOWNLOAD_SCRIPT } from "./download-script";
import { nextPaint } from "./download";
import { renderComparesForSnapshot } from "./snapshot-compares";

const HIDE_ATTR = "data-snapshot-hide";
const STEP_ATTR = "data-step";

// Шаги, раскрытые в снапшоте по умолчанию (остальные — по клику).
const OPEN_STEPS = new Set(["final"]);

const FONT_URL_RE = /url\((['"]?)([^'")]+\.(woff2|woff|ttf|otf))\1\)/gi;
const FONT_MIME: Record<string, string> = {
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
};

// <details>/<summary> вместо кнопки: сворачивание без JS.
const EXTRA_CSS = `summary { list-style: none; }
summary::-webkit-details-marker { display: none; }`;

// Хром снапшота: общая шапка, табы «Прогоны / Сравнения», панели сравнений.
// Токены (--surface, --ink, …) приходят из инлайненного globals.css.
const SNAP_CSS = `.snap-shell { min-height: 100vh; }
.snap-header { border-bottom: 1px solid var(--line); background: var(--surface); }
.snap-header-inner { max-width: 1600px; margin: 0 auto; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; padding: 12px 16px 0; }
.snap-brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
.snap-logo { display: flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 12px; background: var(--primary); color: var(--on-primary); flex-shrink: 0; }
.snap-title { font-family: var(--font-display); font-size: 16px; font-weight: 600; color: var(--ink); white-space: nowrap; }
.snap-title-dim { font-weight: 400; color: var(--ink-3); }
.snap-meta { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.snap-meta-item { display: flex; align-items: baseline; gap: 6px; }
.snap-meta-label { font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.1em; color: var(--ink-3); }
.snap-meta-value { font-size: 15px; font-weight: 600; color: var(--primary); font-variant-numeric: tabular-nums; }
.snap-subtitle { max-width: 1600px; margin: 0 auto; padding: 4px 16px 10px; font-size: 11px; color: var(--ink-3); }
@media (min-width: 768px) { .snap-header-inner { padding: 12px 24px 0; } .snap-subtitle { padding: 4px 24px 10px; } }

.snap-tab-input, .snap-compare-input { position: absolute; opacity: 0; pointer-events: none; }
.snap-tabbar { max-width: 1600px; margin: 0 auto; display: flex; gap: 4px; padding: 12px 16px 0; }
@media (min-width: 768px) { .snap-tabbar { padding: 12px 24px 0; } }
.snap-tab { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--line); border-bottom: none; border-radius: 12px 12px 0 0; background: var(--surface-2); color: var(--ink-2); font-size: 13px; font-weight: 500; padding: 8px 16px; cursor: pointer; user-select: none; }
#snap-tab-runs:checked ~ .snap-tabbar label[for="snap-tab-runs"],
#snap-tab-compares:checked ~ .snap-tabbar label[for="snap-tab-compares"] { background: var(--surface); color: var(--primary); border-color: var(--line-strong); }
.snap-panel { display: none; }
#snap-tab-runs:checked ~ .snap-panel-runs { display: block; }
#snap-tab-compares:checked ~ .snap-panel-compares { display: block; }
.snap-panel-compares { max-width: 1600px; margin: 0 auto; padding: 16px; }
@media (min-width: 768px) { .snap-panel-compares { padding: 20px 24px 32px; } }

.snap-compare-tabbar { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; }
.snap-compare-tab { display: inline-flex; flex-direction: column; gap: 2px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); padding: 8px 12px; cursor: pointer; user-select: none; }
.snap-compare-tab-ids { font-family: var(--font-mono); font-size: 11px; font-weight: 600; color: var(--ink); }
.snap-compare-tab-meta { font-size: 10px; color: var(--ink-3); }
.snap-compare-panel { display: none; }
.snap-compare-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; margin-bottom: 12px; }
.snap-compare-ids { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.snap-compare-badge { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 6px; background: var(--primary); color: var(--on-primary); font-size: 10px; font-weight: 700; }
.snap-compare-id { font-family: var(--font-mono); font-size: 12px; font-weight: 600; color: var(--ink); }
.snap-compare-arrow { color: var(--ink-3); }
.snap-compare-meta { font-size: 11px; color: var(--ink-3); }
.snap-ai { border: 1px solid var(--line); border-radius: 16px; background: var(--surface); box-shadow: var(--shadow-card); padding: 16px 18px; margin-bottom: 14px; }
.snap-ai-title { font-size: 13px; font-weight: 600; color: var(--ink); margin: 0 0 8px; }
.snap-ai-text { white-space: pre-wrap; font-size: 13px; line-height: 1.6; color: var(--ink); }
.snap-ai-foot { margin: 12px 0 0; padding-top: 10px; border-top: 1px solid var(--line); font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--ink-3); }
.snap-sidebyside { display: grid; gap: 14px; grid-template-columns: 1fr; }
@media (min-width: 1280px) { .snap-sidebyside { grid-template-columns: 1fr 1fr; align-items: start; } }
.snap-missing { border: 1px dashed var(--line-strong); border-radius: 16px; background: var(--surface-2); padding: 24px; text-align: center; }
.snap-missing-id { font-family: var(--font-mono); font-size: 12px; font-weight: 600; color: var(--ink); margin: 8px 0 4px; }
.snap-missing-text { font-size: 12px; color: var(--ink-3); max-width: 44ch; margin: 0 auto; line-height: 1.6; text-wrap: balance; }
.snap-compares-empty { border: 1px dashed var(--line-strong); border-radius: 16px; background: var(--surface); padding: 48px 24px; text-align: center; }
.snap-compares-empty-title { font-size: 15px; font-weight: 600; color: var(--ink); margin: 0 0 6px; }
.snap-compares-empty-text { font-size: 12px; color: var(--ink-3); max-width: 52ch; margin: 0 auto; line-height: 1.6; }`;

const FEATHER_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="18" height="18" aria-hidden="true"><path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z"/><line x1="16" y1="8" x2="2" y2="22"/><line x1="17.5" y1="15" x2="9" y2="15"/></svg>`;

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

// Motion-анимации раскрытия оставляют в DOM инлайновые opacity/transform/height,
// которые в момент клонирования ещё не доиграли (контент выглядит пустым и
// полупрозрачным). В статике убираем их — размеры и видимость задаёт CSS.
function stripMotionStyles(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>("[style]").forEach((el) => {
    el.style.removeProperty("opacity");
    el.style.removeProperty("transform");
    el.style.removeProperty("height");
    if (!el.getAttribute("style")) el.removeAttribute("style");
  });
}

// Шаги в приложении — кнопка + React-состояние раскрытия. В статике переводим
// каждый шаг в <details>, чтобы контент оставался доступен без JS.
function stepsToDetails(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>(`[${STEP_ATTR}]`).forEach((step) => {
    // В живом дашборде раскрываются только завершённые шаги (done/error) — в
    // статике оставляем так же, чтобы «ожидание» не открывалось в пустоту.
    if (step.getAttribute("data-clickable") !== "true") return;
    const button = step.querySelector(":scope > button");
    if (!button) return;
    const stepId = step.getAttribute(STEP_ATTR) ?? "";

    const details = document.createElement("details");
    details.className = step.className;
    details.setAttribute(STEP_ATTR, stepId);
    if (OPEN_STEPS.has(stepId)) details.open = true;

    const summary = document.createElement("summary");
    summary.className = button.className;
    summary.innerHTML = button.innerHTML;
    details.appendChild(summary);

    Array.from(step.children).forEach((child) => {
      if (child !== button) details.appendChild(child);
    });
    step.replaceWith(details);
  });
}

function collectCss(): string {
  const parts: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules)) parts.push(rule.cssText);
    } catch {
      // Кросс-доменный лист (например, Google Fonts) — правил не видно, пропускаем.
    }
  }
  return parts.join("\n");
}

// next/font отдаёт шрифты по относительным путям /_next/static/media/... — в
// отвязанном файле они не разрешатся, поэтому инлайним их как data:URL.
async function inlineFonts(css: string): Promise<string> {
  const urls = new Set<string>();
  for (const match of css.matchAll(FONT_URL_RE)) urls.add(match[2]);

  const inlined = new Map<string, string>();
  await Promise.all(
    Array.from(urls).map(async (url) => {
      try {
        const res = await fetch(new URL(url, window.location.href).href);
        if (!res.ok) return;
        const ext = url.split(".").pop()?.toLowerCase() ?? "woff2";
        const mime = FONT_MIME[ext] ?? "font/woff2";
        inlined.set(url, `data:${mime};base64,${toBase64(await res.arrayBuffer())}`);
      } catch {
        // Не достали файл — оставляем исходный url (сработает фолбэк-шрифт).
      }
    }),
  );

  return css.replace(FONT_URL_RE, (full, quote: string, url: string) => {
    const data = inlined.get(url);
    return data ? `url(${quote}${data}${quote})` : full;
  });
}

function escapeHtml(text: string): string {
  const map: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  return text.replace(/[&<>"]/g, (ch) => map[ch] ?? ch);
}

// Собирает самодостаточный HTML-документ со всеми прогонами и сравнениями.
export async function buildSnapshotHtml(): Promise<string> {
  const main = document.querySelector("main");
  if (!main) throw new Error("Не найден <main> дашборда");

  // Сравнения рендерим до клонирования: данные из БД + React в скрытый контейнер.
  // Сбой сравнений не должен ронять снапшот — деградируем до «только прогоны».
  let compares = { html: "", count: 0, css: "" };
  try {
    compares = await renderComparesForSnapshot();
  } catch (e) {
    console.error("[pipeline-run] снапшот: сравнения не встроились:", e);
  }

  // В статике нет React-состояния, поэтому раскрываем все шаги до клонирования,
  // а после — возвращаем прежнее состояние, чтобы не менять вид дашборда.
  const previousExpanded = getSnapshot().expanded;
  expandAll();
  await nextPaint();

  const clone = main.cloneNode(true) as HTMLElement;
  setExpanded(previousExpanded);

  clone.querySelectorAll(`[${HIDE_ATTR}]`).forEach((el) => el.remove());
  stepsToDetails(clone);
  stripMotionStyles(clone);

  // Шапку дашборда заменяем общей шапкой снапшота (прогоны + сравнения).
  clone.querySelector("header")?.remove();
  const runsHtml = clone.innerHTML;

  // Шаги внутри сравнений тоже переводим в <details>.
  const comparesWrap = document.createElement("div");
  comparesWrap.innerHTML = compares.html;
  stepsToDetails(comparesWrap);
  stripMotionStyles(comparesWrap);
  const comparesHtml = comparesWrap.innerHTML;

  const runs = Object.values(getSnapshot().runs);
  const totalCost = runs.reduce((acc, r) => acc + sumStepCosts(r.costs), 0);
  const dateStr = new Date().toLocaleString("ru-RU");
  const title = `ContentFactory · снапшот прогонов · ${dateStr}`;

  const comparesTab = `<label class="snap-tab" for="snap-tab-compares" role="tab">Сравнения · ${compares.count}</label>`;
  const comparesPanel =
    compares.count > 0
      ? comparesHtml
      : `<div class="snap-compares-empty">
  <p class="snap-compares-empty-title">Сохранённых сравнений пока нет</p>
  <p class="snap-compares-empty-text">Открой /dev/compare, выбери два прогона и нажми «Сравнить с GLM 5.3» — разбор сохранится в этом браузере и попадёт в следующий снапшот.</p>
</div>`;

  const css = `${await inlineFonts(collectCss())}\n${EXTRA_CSS}\n${SNAP_CSS}\n${compares.css}`;

  return `<!doctype html>
<html lang="${document.documentElement.lang || "ru"}" class="${document.documentElement.className}"${document.documentElement.getAttribute("data-theme") === "dark" ? ' data-theme="dark"' : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
${css}
</style>
</head>
<body class="${document.body.className}">
<main class="snap-shell">
  <header class="snap-header">
    <div class="snap-header-inner">
      <div class="snap-brand">
        <span class="snap-logo">${FEATHER_SVG}</span>
        <span class="snap-title">ContentFactory <span class="snap-title-dim">· Pipeline Run</span></span>
      </div>
      <div class="snap-meta">
        <span class="snap-meta-item"><span class="snap-meta-label">итого</span><span class="snap-meta-value">${escapeHtml(formatCost(totalCost))}</span></span>
        <span class="snap-meta-item"><span class="snap-meta-value">${runs.length}</span><span class="snap-meta-label">${escapeHtml(runsWord(runs.length))}</span></span>
        ${compares.count > 0 ? `<span class="snap-meta-item"><span class="snap-meta-value">${compares.count}</span><span class="snap-meta-label">${escapeHtml(pluralizeRu(compares.count, ["сравнение", "сравнения", "сравнений"]))}</span></span>` : ""}
      </div>
    </div>
    <p class="snap-subtitle">статичный снапшот · только просмотр · ${escapeHtml(dateStr)}</p>
  </header>

  <input class="snap-tab-input" type="radio" name="snap-tab" id="snap-tab-runs" checked>
  <input class="snap-tab-input" type="radio" name="snap-tab" id="snap-tab-compares">
  <div class="snap-tabbar" role="tablist" aria-label="Разделы снапшота">
    <label class="snap-tab" for="snap-tab-runs" role="tab">Прогоны · ${runs.length}</label>
    ${comparesTab}
  </div>

  <div class="snap-panel snap-panel-runs">${runsHtml}</div>
  <section class="snap-panel snap-panel-compares" aria-label="Сравнения">${comparesPanel}</section>
</main>
<script>
${DOWNLOAD_SCRIPT}
</script>
</body>
</html>`;
}

// Скачивает снапшот одним файлом: открывается локально и хостится как есть.
export async function downloadSnapshot(): Promise<void> {
  const html = await buildSnapshotHtml();
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `contentfactory-snapshot-${new Date().toISOString().slice(0, 10)}.html`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
