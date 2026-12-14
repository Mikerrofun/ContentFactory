// Diff-вьюер SEARCH/REPLACE: что поменял cleaner (− красный / + зелёный).
import type { DiffBlock } from "../../model/types";

function Row({ sign, text, tone }: { sign: string; text: string; tone: "del" | "add" }) {
  const isDel = tone === "del";
  return (
    <div className="flex gap-2">
      <span
        aria-hidden="true"
        className={`flex h-5 w-5 shrink-0 select-none items-center justify-center rounded font-mono text-[11px] font-semibold ${
          isDel ? "bg-error-soft text-error" : "bg-success-soft text-success"
        }`}
      >
        {sign}
      </span>
      <pre
        className={`min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-words rounded-md px-2 py-1 font-mono text-[11px] leading-relaxed ${
          isDel ? "bg-error-soft/60 text-error" : "bg-success-soft/60 text-success"
        }`}
      >
        {text || " "}
      </pre>
    </div>
  );
}

export function DiffView({ blocks, ok = true }: { blocks: DiffBlock[]; ok?: boolean }) {
  if (blocks.length === 0) {
    return (
      <div className="px-4 py-3 text-xs text-ink-3">
        {ok ? "Нет изменений (NO_CHANGES — модель не нашла правок)." : "Откат к assembled: правки не применились (guard/пустой diff после повторов)."}
      </div>
    );
  }
  return (
    <div className="divide-y divide-line border-t border-line">
      {blocks.map((b, i) => (
        <div key={i} className="space-y-1.5 px-4 py-2.5">
          <Row sign="−" text={b.search} tone="del" />
          <Row sign="+" text={b.replace} tone="add" />
        </div>
      ))}
    </div>
  );
}
