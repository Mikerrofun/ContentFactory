// Лаунчер: режим (exact/random/batch), пиллар, список якорей (группы по pillar), запуск.
"use client";
import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Brain, Cpu, Crosshair, GitCompareArrows, Layers, Play, Rocket, Shuffle, Sparkles } from "lucide-react";
import type { AnchorsByPillar, ModelProfile, Pillar, RunMode } from "../model/types";
import { MAX_RUNS, PILLAR_LEGEND } from "../config";
import { fetchAnchors } from "../api/anchors";
import { startRuns, type RunHandle } from "../api/sse";
import { upsert } from "../model/store";
import { ComparePicker } from "./compare/ComparePicker";
import { SegmentedControl } from "./common/SegmentedControl";
import { Badge } from "./common/Badge";
import { cn } from "@/shared/lib/utils";

const PILLARS: Pillar[] = ["PROOF", "METHOD", "TRUST", "HUMAN"];

const PILLAR_DOT: Record<Pillar, string> = {
  PROOF: "bg-info",
  METHOD: "bg-plum",
  TRUST: "bg-success",
  HUMAN: "bg-warning",
};

const MODES: Array<{ id: RunMode; label: string; hint: string; icon: typeof Crosshair }> = [
  { id: "exact", label: "Exact", hint: "по выбранному якорю", icon: Crosshair },
  { id: "random", label: "Random", hint: "случайный якорь по пиллару", icon: Shuffle },
  { id: "batch", label: "Batch", hint: "2–3 прогона параллельно", icon: Layers },
];

const MODEL_PROFILES: Array<{ id: ModelProfile; label: string; hint: string; icon: typeof Cpu }> = [
  { id: "base", label: "Base", hint: "штатный OpenRouter (MODEL_REGISTRY) — все этапы", icon: Cpu },
  {
    id: "gemini",
    label: "Gemini",
    hint: "Drafts · Validation (аналитик, синтезатор) · Regeneration · Title → Google AI Studio",
    icon: Sparkles,
  },
  {
    id: "claudehub",
    label: "ClaudeHub",
    hint: "Drafts · Judge · Validation · Regeneration · Punctuation · Title → ClaudeHub (Claude Opus 5 → GPT-6 Astra → Claude Sonnet 5.5)",
    icon: Brain,
  },
];

// Этапы пайплайна (канон: bundle → eval → assembled → cleaned → drafts → judge →
// validation → regeneration → punctuation → title → final), которые уводит выбранный профиль.
const GEMINI_STAGES: Array<{ modelCase: string; stage: string }> = [
  { modelCase: "drafts", stage: "Drafts · G3 ×3" },
  { modelCase: "analyst", stage: "Validation · аналитик" },
  { modelCase: "synthesizer", stage: "Validation · синтезатор" },
  { modelCase: "regenerator", stage: "Regeneration" },
  { modelCase: "title", stage: "Title" },
];

const GEMINI_MODEL_CHAIN = ["gemini-helium", "gemini-4-hydrogen", "gemini-3.8-flash"];

const CLAUDEHUB_STAGES: Array<{ modelCase: string; stage: string }> = [
  { modelCase: "drafts", stage: "Drafts · G3 ×3" },
  { modelCase: "generation", stage: "Judge · G4/G5" },
  { modelCase: "analyst", stage: "Validation · аналитик" },
  { modelCase: "groundedness", stage: "Validation · 5 чекеров" },
  { modelCase: "synthesizer", stage: "Validation · синтезатор" },
  { modelCase: "regenerator", stage: "Regeneration" },
  { modelCase: "punctuation", stage: "Punctuation" },
  { modelCase: "title", stage: "Title" },
];

const CLAUDEHUB_MODEL_CHAIN = ["claude-opus-5", "gpt-6-astra", "claude-sonnet-5-5"];

type ProfileCard = {
  destination: string;
  stages: Array<{ modelCase: string; stage: string }>;
  chain: string[];
  restStages: string;
  priceNote?: string;
};

const PROFILE_CARDS: Partial<Record<ModelProfile, ProfileCard>> = {
  gemini: {
    destination: "в Google AI Studio уходят этапы",
    stages: GEMINI_STAGES,
    chain: GEMINI_MODEL_CHAIN,
    restStages: "Остальные этапы (Bundle, Eval, Assembled, Cleaned, Judge, Final) — Base · OpenRouter.",
  },
  claudehub: {
    destination: "в ClaudeHub уходят этапы",
    stages: CLAUDEHUB_STAGES,
    chain: CLAUDEHUB_MODEL_CHAIN,
    restStages:
      "Остальные этапы (Bundle, Eval · EvalKit, Cleaned · G2, Assembled · G1, Final) — Base · OpenRouter.",
    priceNote:
      "Тариф ClaudeHub: $0.40 / 1M токенов (вход и выход). Цена этапа считается по токенам из usage ответа; если прокси usage не вернул — cost = 0.",
  },
};

export function RunLauncher({ onStreamClosed }: { onStreamClosed?: () => void }) {
  const [tab, setTab] = useState<"run" | "compare">("run");
  const [mode, setMode] = useState<RunMode>("exact");
  const [modelProfile, setModelProfile] = useState<ModelProfile>("base");
  const [pillar, setPillar] = useState<Pillar>("PROOF");
  const [anchors, setAnchors] = useState<AnchorsByPillar>({ PROOF: [], METHOD: [], TRUST: [], HUMAN: [] });
  // Состояние загрузки якорей: раньше ошибка запроса молча превращалась в
  // «пусто», теперь loading/error видны отдельно от действительно пустого списка.
  const [anchorsStatus, setAnchorsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [anchorsError, setAnchorsError] = useState<string | null>(null);
  const [anchorsRetry, setAnchorsRetry] = useState(0);
  const [anchorId, setAnchorId] = useState<string>("");
  const [count, setCount] = useState(3);
  const handles = useRef<RunHandle[]>([]);
  const anchorRingId = useId();

  useEffect(() => {
    const ctrl = new AbortController();
    fetchAnchors({ signal: ctrl.signal })
      .then((a) => {
        if (ctrl.signal.aborted) return;
        setAnchors(a);
        setAnchorsStatus("ready");
        setAnchorsError(null);
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        setAnchorsStatus("error");
        setAnchorsError(e instanceof Error ? e.message : String(e));
      });
    return () => ctrl.abort();
  }, [anchorsRetry]);

  useEffect(() => {
    const ref = handles;
    return () => {
      ref.current.forEach((h) => h.abort());
    };
  }, []);

  const retryAnchors = () => {
    setAnchorsStatus("loading");
    setAnchorsError(null);
    setAnchorsRetry((n) => n + 1);
  };

  const list = anchors[pillar] ?? [];
  const profileCard = PROFILE_CARDS[modelProfile];

  const start = () => {
    const input =
      mode === "batch"
        ? { mode, pillar, count, modelProfile }
        : mode === "exact"
          ? { mode, pillar, anchorIds: anchorId ? [anchorId] : undefined, modelProfile }
          : { mode, pillar, modelProfile };
    const handle = startRuns(input, {
      onEvent: upsert,
      onDone: () => onStreamClosed?.(),
      onError: (m) => {
        console.error("[pipeline-run]", m);
        onStreamClosed?.();
      },
    });
    handles.current.push(handle);
  };

  return (
    <section
      className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]"
      data-snapshot-hide
      aria-label="Запуск нового прогона"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5 md:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-primary-soft text-primary"
          >
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={tab}
                initial={{ opacity: 0, rotate: -35, scale: 0.5, y: 6 }}
                animate={{ opacity: 1, rotate: 0, scale: 1, y: 0 }}
                exit={{ opacity: 0, rotate: 30, scale: 0.5, y: -6 }}
                transition={{ type: "spring", stiffness: 480, damping: 30 }}
                className="flex"
              >
                {tab === "run" ? <Rocket size={19} strokeWidth={1.8} /> : <GitCompareArrows size={19} strokeWidth={1.8} />}
              </motion.span>
            </AnimatePresence>
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold leading-tight text-ink">
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={tab}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18, ease: "easeOut" }}
                  className="inline-block"
                >
                  {tab === "run" ? "Новый прогон" : "Сравнение прогонов"}
                </motion.span>
              </AnimatePresence>
            </h2>
            <p className="text-xs text-ink-3">
              {tab === "run" ? "режим · пиллар · якорь" : "два прогона из БД · AI-разбор"}
            </p>
          </div>
        </div>

        <SegmentedControl
          role="tablist"
          ariaLabel="Раздел лаунчера"
          options={[
            { id: "run", label: "Прогон", icon: Rocket },
            { id: "compare", label: "Сравнение", icon: GitCompareArrows },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>

      {/* Контент вкладки: при переключении мягко проявляется, а не подменяется резко */}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={tab}
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8, transition: { duration: 0.16, ease: "easeIn" } }}
          transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
        >
      {tab === "compare" ? <ComparePicker /> : null}

      {tab === "run" ? (
      <>
      <div className="space-y-4 px-5 py-5 md:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <span className="w-16 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">режим</span>
          <SegmentedControl
            role="group"
            ariaLabel="Режим запуска"
            options={MODES}
            value={mode}
            onChange={setMode}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="w-16 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">модель</span>
          <SegmentedControl
            role="group"
            ariaLabel="Профиль моделей"
            options={MODEL_PROFILES}
            value={modelProfile}
            onChange={setModelProfile}
          />
        </div>

        {profileCard ? (
          <div className="rounded-xl border border-primary/20 bg-primary-softer/70 px-3.5 py-3 text-[11px] leading-relaxed text-ink-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                {profileCard.destination}
              </span>
              {profileCard.stages.map((s) => (
                <Badge key={s.modelCase} tone="blue">
                  {s.stage}
                </Badge>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-ink-3">
              <span className="text-[10px] font-semibold uppercase tracking-[0.1em]">цепочка</span>
              {profileCard.chain.map((model, i) => (
                <span key={model} className="inline-flex items-center gap-1.5">
                  {i > 0 ? <span aria-hidden="true">→</span> : null}
                  <span className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
                    {model}
                  </span>
                </span>
              ))}
              <span className="ml-1">без отката на OpenRouter</span>
            </div>
            <div className="mt-1.5 text-ink-3">{profileCard.restStages}</div>
            {profileCard.priceNote ? <div className="mt-1.5 text-ink-3">{profileCard.priceNote}</div> : null}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <span className="w-16 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">пиллар</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Пиллар">
            {PILLARS.map((p) => {
              const active = pillar === p;
              return (
                <motion.button
                  key={p}
                  type="button"
                  onClick={() => {
                    setPillar(p);
                    setAnchorId("");
                  }}
                  aria-pressed={active}
                  whileTap={{ scale: 0.92 }}
                  transition={{ type: "spring", stiffness: 500, damping: 32 }}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold tracking-wide transition-colors duration-200",
                    active
                      ? "border-primary/50 bg-primary-soft text-primary-strong shadow-sm"
                      : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink",
                  )}
                >
                  <motion.span
                    aria-hidden="true"
                    animate={active ? { scale: [1, 1.6, 1] } : { scale: 1 }}
                    transition={{ duration: 0.45, ease: "easeOut" }}
                    className={cn("h-1.5 w-1.5 rounded-full", PILLAR_DOT[p])}
                  />
                  {p}
                </motion.button>
              );
            })}
          </div>
        </div>

        {mode === "exact" ? (
          <div>
            <div className="mb-1.5 flex flex-wrap items-baseline gap-2">
              <span className="w-16 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">якорь</span>
              <span className="text-[11px] text-ink-3">{PILLAR_LEGEND[pillar].join(" / ")}</span>
            </div>
            <div
              className="flex max-h-40 flex-wrap gap-1.5 overflow-auto rounded-xl border border-line bg-surface-2/50 p-2"
              aria-busy={anchorsStatus === "loading"}
            >
              {anchorsStatus === "loading" ? (
                <span className="px-1 py-1 text-xs text-ink-3">Загрузка якорей…</span>
              ) : anchorsStatus === "error" ? (
                <span className="flex flex-wrap items-center gap-2 px-1 py-1 text-xs text-error" role="alert">
                  <span>Не удалось загрузить якоря — БД недоступна.</span>
                  <button
                    type="button"
                    onClick={retryAnchors}
                    className="rounded-md border border-error/30 bg-error-soft px-2 py-1 text-[11px] font-medium text-error transition-colors hover:bg-error hover:text-on-error"
                  >
                    Повторить
                  </button>
                </span>
              ) : list.length === 0 ? (
                <span className="px-1 py-1 text-xs text-ink-3">Для этого пиллара якорей нет.</span>
              ) : (
                list.map((a) => {
                  // Название чанка: topic, если есть; иначе id (у knowledge topic в БД null).
                  const label = a.topic?.trim() ? a.topic : a.id;
                  const active = anchorId === a.id;
                  return (
                    <motion.button
                      key={a.id}
                      type="button"
                      onClick={() => setAnchorId(a.id)}
                      aria-pressed={active}
                      whileTap={{ scale: 0.93 }}
                      transition={{ type: "spring", stiffness: 500, damping: 32 }}
                      className={cn(
                        "relative rounded-lg border px-2 py-1 text-left text-[11px] leading-snug transition-colors duration-200",
                        active
                          ? "border-primary/50 bg-primary-soft text-primary-strong shadow-sm"
                          : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink",
                      )}
                      title={a.topic ? `${a.id} · ${a.topic}` : a.id}
                    >
                      {active ? (
                        <motion.span
                          layoutId={anchorRingId}
                          aria-hidden="true"
                          className="pointer-events-none absolute -inset-[3px] rounded-[10px] border-2 border-primary/55"
                          transition={{ type: "spring", stiffness: 480, damping: 38 }}
                        />
                      ) : null}
                      <span className="relative">{label}</span>
                      <span className="relative ml-1 tabular-nums text-ink-3">· {a.id}</span>
                      <span className="relative ml-1 text-ink-3">· {a.type}</span>
                    </motion.button>
                  );
                })
              )}
            </div>
            {anchorsStatus === "error" ? (
              <details className="mt-1.5 text-[11px] text-ink-3">
                <summary className="cursor-pointer select-none hover:text-ink-2">Подробности ошибки</summary>
                <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface-2/60 p-2 font-mono text-[10px] leading-relaxed text-ink-2">
                  {anchorsError ?? "неизвестная ошибка"}
                </pre>
                <p className="mt-1.5">Если повтор не помогает — проверь доступность БД (Supabase pooler), затем снова «Повторить».</p>
              </details>
            ) : null}
          </div>
        ) : null}

        {mode === "batch" ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="w-16 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">прогонов</span>
            <div className="flex gap-1.5" role="group" aria-label="Количество прогонов">
              {[2, 3].map((n) => {
                const active = count === n;
                return (
                  <motion.button
                    key={n}
                    type="button"
                    onClick={() => setCount(Math.min(n, MAX_RUNS))}
                    aria-pressed={active}
                    whileTap={{ scale: 0.88 }}
                    transition={{ type: "spring", stiffness: 500, damping: 30 }}
                    className={cn(
                      "h-8 w-9 rounded-lg border text-xs font-semibold tabular-nums transition-colors duration-200",
                      active
                        ? "border-primary/50 bg-primary-soft text-primary-strong shadow-sm"
                        : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink",
                    )}
                  >
                    {n}
                  </motion.button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-line bg-primary-softer/60 px-5 py-3.5 md:px-6">
        <motion.button
          type="button"
          onClick={start}
          disabled={mode === "exact" && (anchorsStatus !== "ready" || !anchorId)}
          whileTap={{ scale: 0.97, y: 1 }}
          transition={{ type: "spring", stiffness: 500, damping: 32 }}
          className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-on-primary shadow-sm transition-colors duration-200 hover:bg-primary-strong hover:shadow-md disabled:cursor-not-allowed disabled:opacity-40"
          title={mode === "exact" && anchorsStatus === "error" ? "Сначала загрузи якоря (Повторить)" : undefined}
        >
          <Play size={15} strokeWidth={2.2} fill="currentColor" aria-hidden="true" />
          Запустить прогон
        </motion.button>
      </div>
      </>
      ) : null}
        </motion.div>
      </AnimatePresence>
    </section>
  );
}
