// Копирование данных блока в буфер обмена.
// Текст берём прямо из DOM (а не из данных стора), поэтому одинаково работает
// и в живом дашборде, и в статичном HTML-снапшоте, где JS-состояния уже нет.
// Логика продублирована в inline-скрипте снапшота (lib/copy-script.ts) — при
// правках держать их синхронными.

const SKIP_SELECTOR = "[data-copy-skip]";

// Ждём два кадра отрисовки: после раскрытия шагов React должен успеть
// перерисовать DOM, прежде чем мы прочитаем его текст.
export function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

// Полный текст области (шага или карточки): раскрываем вложенные <details>,
// прячем служебные элементы (кнопки копирования, шевроны), читаем innerText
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

// navigator.clipboard недоступен в кросс-доменном iframe предпросмотра и на
// file://, поэтому есть запасной путь через execCommand. Плюс страховка по
// времени: если writeText не отвечает (нет разрешения/фокуса), не ждём вечно.
const CLIPBOARD_TIMEOUT_MS = 1000;

function execCommandCopy(text: string): boolean {
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "0";
    area.style.left = "0";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      const ok = await Promise.race([
        navigator.clipboard.writeText(text).then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), CLIPBOARD_TIMEOUT_MS)),
      ]);
      if (ok) return true;
    } catch {
      // Падаем на execCommand ниже.
    }
  }
  return execCommandCopy(text);
}

export async function copyBlockText(step: HTMLElement): Promise<boolean> {
  return copyToClipboard(blockText(step));
}
