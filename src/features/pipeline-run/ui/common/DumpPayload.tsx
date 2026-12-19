// Полный дамп данных блока/карточки, встроенный в DOM. Его читает скачивание
// (lib/download.ts в живом дашборде и inline-скрипт в статичном снапшоте),
// поэтому файл собирается из данных, а не из видимого текста UI.
import { encodeDumpText } from "../../lib/run-dump";

export function DumpPayload({ kind, text }: { kind: "run" | "step"; text: string }) {
  return (
    <script
      type="application/json"
      data-download-text={kind}
      dangerouslySetInnerHTML={{ __html: encodeDumpText(text) }}
    />
  );
}
