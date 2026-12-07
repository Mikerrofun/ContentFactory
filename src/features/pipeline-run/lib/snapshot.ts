// Статичный HTML-снапшот дашборда: клонируем уже отрендеренный DOM, инлайним CSS
// и шрифты → один самодостаточный файл. Удаление и генерация в снапшоте
// отсутствуют, шаги сворачиваются нативным <details>, а из интерактива остаётся
// только копирование данных блока (inline-скрипт COPY_SCRIPT).
import { expandAll, getSnapshot, setExpanded } from "../model/store";
import { COPY_SCRIPT } from "./copy-script";

const HIDE_ATTR = "data-snapshot-hide";
const STEP_ATTR = "data-step";
const SUBTITLE_ATTR = "data-snapshot-subtitle";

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

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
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

// Собирает самодостаточный HTML-документ со всеми прогонами из стора.
export async function buildSnapshotHtml(): Promise<string> {
  const main = document.querySelector("main");
  if (!main) throw new Error("Не найден <main> дашборда");

  // В статике нет React-состояния, поэтому раскрываем все шаги до клонирования,
  // а после — возвращаем прежнее состояние, чтобы не менять вид дашборда.
  const previousExpanded = getSnapshot().expanded;
  expandAll();
  await nextPaint();

  const clone = main.cloneNode(true) as HTMLElement;
  setExpanded(previousExpanded);

  clone.querySelectorAll(`[${HIDE_ATTR}]`).forEach((el) => el.remove());
  stepsToDetails(clone);

  const subtitle = clone.querySelector(`[${SUBTITLE_ATTR}]`);
  if (subtitle) subtitle.textContent = "статичный снапшот прогонов · только просмотр";

  const css = `${await inlineFonts(collectCss())}\n${EXTRA_CSS}`;
  const title = `ContentFactory · снапшот прогонов · ${new Date().toLocaleString("ru-RU")}`;

  return `<!doctype html>
<html lang="${document.documentElement.lang || "ru"}" class="${document.documentElement.className}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
${css}
</style>
</head>
<body class="${document.body.className}">
${clone.outerHTML}
<script>
${COPY_SCRIPT}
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
