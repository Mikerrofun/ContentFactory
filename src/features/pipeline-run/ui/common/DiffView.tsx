// Diff-вьюер SEARCH/REPLACE: что поменял cleaner (− красный / + зелёный).
import type { DiffBlock } from "../../model/types";

function Row({ sign, text, tone }: { sign: string; text: string; tone: "del" | "add" }) {
  const color = tone === "del" ? "text-red-300 bg-red-950/40" : "text-emerald-300 bg-emerald-950/40";
  return (
    <div className="flex gap-2">
      <span className={`w-4 shrink-0 select-none text-center font-mono ${color}`}>{sign}</span>
      <pre className={`min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-words font-mono text-xs ${color}`}>
        {text || " "}
      </pre>
    </div>
  );
}

export function DiffView({ blocks, ok = true }: { blocks: DiffBlock[]; ok?: boolean }) {
  if (blocks.length === 0) {
    return (
      <div className="px-4 py-3 text-xs text-slate-500">
        {ok ? "Нет изменений (NO_CHANGES — модель не нашла правок)." : "Откат к assembled: правки не применились (guard/пустой diff после повторов)."}
      </div>
    );
  }
  return (
    <div className="divide-y divide-slate-800">
      {blocks.map((b, i) => (
        <div key={i} className="space-y-1 px-4 py-2">
          <Row sign="−" text={b.search} tone="del" />
          <Row sign="+" text={b.replace} tone="add" />
        </div>
      ))}
    </div>
  );
}