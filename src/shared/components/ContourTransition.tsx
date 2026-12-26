"use client";
// Плавный переход между контурами Dev Workbench ⇄ User Studio.
// Оверлей-«полотно» раскрывается кругом из точки клика по кнопке, под ним
// выполняется навигация, затем полотно уезжает вверх и открывает новый контур.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import { MotionConfig, motion, useReducedMotion } from "motion/react";
import { Feather, Loader2 } from "lucide-react";

export interface ContourTransitionOptions {
  title: string;
  subtitle?: string;
  // Точка старта раскрытия в процентах вьюпорта (центр кнопки).
  origin?: { x: number; y: number } | null;
  // Сама навигация: вызывается, когда полотно уже закрыло экран.
  run: () => Promise<void> | void;
}

interface ContourTransitionApi {
  transitioning: boolean;
  start: (options: ContourTransitionOptions) => Promise<void>;
}

interface ActiveTransition {
  id: number;
  title: string;
  subtitle: string;
  origin: { x: number; y: number };
  phase: "cover" | "reveal";
  fromPath: string | null;
}

const Context = createContext<ContourTransitionApi | null>(null);

const EASE_COVER: [number, number, number, number] = [0.65, 0, 0.35, 1];
const EASE_REVEAL: [number, number, number, number] = [0.76, 0, 0.24, 1];
const COVER_MS = 440;
const REVEAL_MS = 560;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clampOrigin(origin: ContourTransitionOptions["origin"]): { x: number; y: number } {
  if (!origin) return { x: 50, y: 0 };
  return {
    x: Math.min(100, Math.max(0, origin.x)),
    y: Math.min(100, Math.max(0, origin.y)),
  };
}

// Следит за сменой маршрута, но рендерится только пока оверлей активен —
// так usePathname не участвует в серверной отрисовке корневого layout.
function PathWatcher({
  active,
  onNavigated,
}: {
  active: ActiveTransition;
  onNavigated: (id: number) => void;
}) {
  const pathname = usePathname();
  const { id, fromPath, phase } = active;
  useEffect(() => {
    if (phase !== "cover" || fromPath === null) return;
    if (pathname !== fromPath) onNavigated(id);
  }, [pathname, fromPath, phase, id, onNavigated]);
  return null;
}

export function ContourTransitionProvider({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion() ?? false;
  const [active, setActive] = useState<ActiveTransition | null>(null);
  const activeRef = useRef<number | null>(null);
  const counterRef = useRef(0);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const t of timers) clearTimeout(t);
      timers.clear();
    };
  }, []);

  const schedule = useCallback((fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timersRef.current.delete(t);
      fn();
    }, ms);
    timersRef.current.add(t);
  }, []);

  const reveal = useCallback((id: number) => {
    if (activeRef.current !== id) return;
    setActive((cur) => (cur && cur.id === id && cur.phase === "cover" ? { ...cur, phase: "reveal" } : cur));
  }, []);

  const finish = useCallback((id: number) => {
    if (activeRef.current !== id) return;
    activeRef.current = null;
    setActive((cur) => (cur && cur.id === id ? null : cur));
  }, []);

  const handleNavigated = useCallback(
    (id: number) => {
      // Даём новому маршруту кадр на отрисовку под полотном.
      schedule(() => reveal(id), reduced ? 40 : 90);
    },
    [reveal, reduced, schedule],
  );

  const start = useCallback(
    async (options: ContourTransitionOptions) => {
      if (activeRef.current !== null) return;
      const id = ++counterRef.current;
      activeRef.current = id;
      setActive({
        id,
        title: options.title,
        subtitle: options.subtitle ?? "",
        origin: clampOrigin(options.origin),
        phase: "cover",
        fromPath: typeof window === "undefined" ? null : window.location.pathname,
      });

      // Сначала полотно закрывает экран, и только потом идёт навигация.
      await sleep(reduced ? 80 : COVER_MS);
      if (activeRef.current !== id) return;

      try {
        await options.run();
      } catch (e) {
        // Навигация не стартовала — открываем текущую страницу обратно.
        reveal(id);
        throw e;
      }

      // Страховка: если маршрут не сменился, всё равно открываемся.
      schedule(() => reveal(id), reduced ? 800 : 4000);
    },
    [reduced, reveal, schedule],
  );

  // Полотно уехало вверх — убираем оверлей из DOM.
  useEffect(() => {
    if (!active || active.phase !== "reveal") return;
    const id = active.id;
    const t = setTimeout(() => finish(id), reduced ? 280 : REVEAL_MS + 80);
    return () => clearTimeout(t);
  }, [active, finish, reduced]);

  const api = useMemo<ContourTransitionApi>(
    () => ({ transitioning: active !== null, start }),
    [active, start],
  );

  const coverDuration = reduced ? 0.12 : 0.52;
  const revealDuration = reduced ? 0.14 : REVEAL_MS / 1000;

  return (
    <Context.Provider value={api}>
      <MotionConfig reducedMotion="user">
        {children}
        {active ? (
          <>
            <PathWatcher active={active} onNavigated={handleNavigated} />
            <motion.div
              key={active.id}
              role="status"
              aria-live="polite"
              aria-label={`Переход: ${active.title}`}
              className="fixed inset-0 z-[100] overflow-hidden"
            >
              <motion.div
                className="absolute inset-0 bg-primary text-on-primary"
                initial={{
                  clipPath: `circle(0% at ${active.origin.x}% ${active.origin.y}%)`,
                  y: "0%",
                }}
                animate={{
                  clipPath: `circle(150% at ${active.origin.x}% ${active.origin.y}%)`,
                  y: active.phase === "reveal" ? "-101%" : "0%",
                }}
                transition={{
                  clipPath: {
                    duration: active.phase === "reveal" ? 0.01 : coverDuration,
                    ease: EASE_COVER,
                  },
                  y: {
                    duration: active.phase === "reveal" ? revealDuration : 0,
                    ease: EASE_REVEAL,
                  },
                }}
              >
                <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
                  <motion.div
                    initial={{ opacity: 0, y: 18 }}
                    animate={{
                      opacity: active.phase === "reveal" ? 0 : 1,
                      y: active.phase === "reveal" ? -14 : 0,
                    }}
                    transition={{
                      duration: active.phase === "reveal" ? 0.2 : coverDuration * 0.8,
                      delay: active.phase === "reveal" || reduced ? 0 : 0.12,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                    className="flex flex-col items-center gap-5"
                  >
                    <div className="flex items-center gap-3">
                      <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-background text-primary shadow-[var(--shadow-lift)]">
                        <Feather size={20} strokeWidth={1.8} aria-hidden="true" />
                      </span>
                      <span className="text-[11px] font-semibold uppercase tracking-[0.32em] text-on-primary/70">
                        ContentFactory
                      </span>
                    </div>

                    <h2 className="font-display text-4xl font-semibold leading-tight text-balance sm:text-6xl">
                      {active.title}
                    </h2>

                    {active.subtitle ? (
                      <p className="max-w-sm text-sm leading-relaxed text-pretty text-on-primary/75">
                        {active.subtitle}
                      </p>
                    ) : null}

                    <div className="mt-1 flex flex-col items-center gap-3">
                      <motion.span
                        aria-hidden="true"
                        className="h-px bg-on-primary/40"
                        initial={{ width: 0 }}
                        animate={{ width: active.phase === "reveal" ? 0 : 96 }}
                        transition={{
                          duration: reduced ? 0.1 : 0.45,
                          delay: active.phase === "reveal" ? 0 : 0.18,
                          ease: EASE_COVER,
                        }}
                      />
                      <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-on-primary/70">
                        <Loader2 size={13} strokeWidth={2.2} className="animate-spin" aria-hidden="true" />
                        Переключаю контур
                      </span>
                    </div>
                  </motion.div>
                </div>
              </motion.div>
            </motion.div>
          </>
        ) : null}
      </MotionConfig>
    </Context.Provider>
  );
}

export function useContourTransition(): ContourTransitionApi {
  const ctx = useContext(Context);
  if (!ctx) throw new Error("useContourTransition должен вызываться внутри ContourTransitionProvider");
  return ctx;
}
