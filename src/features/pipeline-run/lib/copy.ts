// Копирование данных блока в буфер обмена.
// Текст берём прямо из DOM (а не из данных стора), поэтому одинаково работает
// и в живом дашборде, и в статичном HTML-снапшоте, где JS-состояния уже нет.
// Логика продублирована в inline-скрипте снапшота (lib/copy-script.ts) — при
// правках держать их синхронными.

const SKIP_SELECTOR = "[data-copy-skip]";

// Полный текст блока: раскрываем вложенные <details>, прячем служебные элементы
// (кнопка копирования, шеврон), читаем innerText и возвращаем всё как было.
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
// file://, поэтому есть запасной путь через execCommand.
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Падаем на execCommand ниже.
  }

  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export async function copyBlockText(step: HTMLElement): Promise<boolean> {
  return copyToClipboard(blockText(step));
}
