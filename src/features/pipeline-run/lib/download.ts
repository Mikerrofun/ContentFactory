// Скачивание данных блока файлом (.txt.gz).
// Основной источник — полный дамп, встроенный в DOM компонентом DumpPayload
// (lib/run-dump.ts): в нём все поля данных, включая не показанные в UI. Если
// дампа нет (старый снапшот), падаем на текст из DOM (blockText).
// Логика продублирована в inline-скрипте снапшота (lib/download-script.ts) — при
// правках держать их синхронными.
import { decodeDumpText } from "./run-dump";

const SKIP_SELECTOR = "[data-copy-skip]";

export type DumpKind = "run" | "step";

function embeddedText(scope: HTMLElement, kind: DumpKind): string | null {
  const el = scope.querySelector<HTMLElement>(`[data-download-text="${kind}"]`);
  return decodeDumpText(el?.textContent);
}

// Ждём два кадра отрисовки: после раскрытия шагов React должен успеть
// перерисовать DOM, прежде чем мы прочитаем его текст.
export function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

// Полный текст области (шага или карточки): раскрываем вложенные <details>,
// прячем служебные элементы (кнопки скачивания, шевроны), читаем innerText
// и возвращаем всё как было.
export function blockText(step: HTMLElement): string {
  const closed: HTMLDetailsElement[] = [];
  step.querySelectorAll<HTMLDetailsElement>("details").forEach((d) => {
    if (!d.open) {
      closed.push(d);
      d.open = true;
    }
  });

  const hidden: Array<{ el: HTMLElement; display: string }> = [];
  step.querySelectorAll<HTMLElement>(SKIP_SELECTOR).forEach((el) => {
    hidden.push({ el, display: el.style.display });
    el.style.display = "none";
  });

  const text = step.innerText ?? step.textContent ?? "";

  hidden.forEach(({ el, display }) => {
    el.style.display = display;
  });
  closed.forEach((d) => {
    d.open = false;
  });

  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function safeName(value: string): string {
  return value
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

// Имя файла из разметки: карточка → contentfactory-<runId>, шаг → ...-<stepId>.
export function blockFileName(scope: HTMLElement): string {
  const runId =
    scope.getAttribute("data-run") ?? scope.closest<HTMLElement>("[data-run]")?.getAttribute("data-run");
  const stepId = scope.getAttribute("data-step");
  return ["contentfactory", runId, stepId]
    .filter((part): part is string => Boolean(part))
    .map(safeName)
    .filter(Boolean)
    .join("-");
}

// Большие дампы не влезают в буфер обмена, поэтому сжимаем gzip'ом средствами
// браузера. Нет CompressionStream — отдаём обычный .txt, файл всё равно скачается.
async function gzipBlob(text: string): Promise<Blob | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const stream = new Blob([text], { type: "text/plain;charset=utf-8" })
      .stream()
      .pipeThrough(new CompressionStream("gzip"));
    return await new Response(stream).blob();
  } catch {
    return null;
  }
}

export interface BlockDownload {
  ok: boolean;
  filename: string;
  bytes: number;
  compressed: boolean;
}

export async function downloadBlockFile(
  scope: HTMLElement,
  kind: DumpKind = "step",
): Promise<BlockDownload> {
  const text = embeddedText(scope, kind) ?? blockText(scope);
  const base = blockFileName(scope);
  const gz = await gzipBlob(text);
  const blob = gz ?? new Blob([text], { type: "text/plain;charset=utf-8" });
  const filename = gz ? `${base}.txt.gz` : `${base}.txt`;

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);

  return { ok: true, filename, bytes: text.length, compressed: Boolean(gz) };
}
