// Блок 8: Validation (главный аналитик, Shadow). Паспорт — evidence, не вердикт:
// score здесь нет по построению. Паспорт и прогресс подэтапов приезжают GET'ом из ValidationRun.
// Пока шаг активен или есть прогресс подэтапов — показываем живую ленту;
// старые снапшоты и /compare без прогресса рендерятся прежним блоком из БД.
import { ChevronRight } from "lucide-react";
import type { ValidationData } from "../../model/types";
import { formatCost, VALIDATION_STEP_ORDER } from "../../config";
import { computeAverageCheckerScore, hasLiveSubSteps } from "../../model/validation-steps";
import { Badge } from "../common/Badge";
import { PassportBody } from "./PassportBody";
import { ValidationChecksBlock } from "./ValidationChecksBlock";
import { SummaryDetails, ValidationSubSteps } from "./ValidationSubSteps";

export function ValidationBlock({
  data,
  totalCost,
  active = false,
}: {
  data: ValidationData;
  totalCost?: number;
  active?: boolean;
}) {
  const checks = data.checks ?? [];
  const hasCostBreakdown =
    data.cost != null ||
    checks.some((check) => check.cost != null) ||
    data.summary?.cost != null;
  const breakdownTotal = hasCostBreakdown
    ? (data.cost ?? 0) +
      checks.reduce((sum, check) => sum + (check.cost ?? 0), 0) +
      (data.summary?.cost ?? 0)
    : undefined;
  const liveCost = VALIDATION_STEP_ORDER.reduce(
    (sum, step) => sum + (data.subSteps[step]?.cost ?? 0),
    0,
  );
  const validationTotal = totalCost ?? breakdownTotal ?? (liveCost > 0 ? liveCost : undefined);
  const avgScore = computeAverageCheckerScore(data);
  const live = hasLiveSubSteps(data) || active;

  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4">
        <div className="flex flex-wrap items-center gap-2">
          {data.verdict ? (
            <Badge tone={data.verdict === "pass" ? "green" : data.verdict === "warn" ? "amber" : "red"} className="text-[12px] font-semibold">
              итог: {data.verdict}
            </Badge>
          ) : null}
          {avgScore !== null ? (
            <Badge tone="blue" className="text-[12px] font-medium">
              ср. score {avgScore.toFixed(2)}
            </Badge>
          ) : null}
          <span className="text-xs text-ink-3">аналитик и отдельные проверки</span>
        </div>
        <div className="text-xs text-ink-2">
          Итого Validation:{" "}
          <span className="font-semibold tabular-nums text-primary">{formatCost(validationTotal)}</span>
        </div>
      </div>

      {live ? (
        <>
          <ValidationSubSteps
            subSteps={data.subSteps}
            active={active}
            fetchState={data.fetchState}
            fetchError={data.fetchError}
          />
          {data.error ? (
            <div className="px-4">
              <Badge tone="red">ошибка валидации: {data.error}</Badge>
              <div className="mt-1 text-[11px] text-ink-3">
                Shadow: пост сохранён как после G7, прогон продолжился до Final.
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <details className="group mx-4 overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
            <summary className="cursor-pointer px-4 py-3 transition-colors hover:bg-primary-softer/50">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <ChevronRight size={14} strokeWidth={2} className="chev shrink-0 text-ink-3" aria-hidden="true" />
                  <span className="text-sm font-semibold text-ink">Аналитик · паспорт текста</span>
                </div>
                <span className="shrink-0 text-xs tabular-nums text-ink-2">цена: {formatCost(data.cost)}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-[11px] text-ink-3">
                {data.model ? (
                  <Badge tone="blue">модель: {data.model}</Badge>
                ) : (
                  <Badge tone="neutral">модель не указана</Badge>
                )}
                <span>паспорт — разбор, не вердикт</span>
                {data.promptVersion ? <span>промпт v{data.promptVersion}</span> : null}
                {data.round != null ? <span>round {data.round}</span> : null}
              </div>
            </summary>

            <div className="space-y-3 border-t border-line py-3">
              {data.error ? (
                <div className="px-4">
                  <Badge tone="red">ошибка аналитика: {data.error}</Badge>
                  <div className="mt-1 text-[11px] text-ink-3">
                    Shadow: пост сохранён как после G7, прогон продолжился до Final.
                  </div>
                </div>
              ) : null}

              {data.passport ? (
                <PassportBody passport={data.passport} />
              ) : data.fetchState === "loading" ? (
                <div className="px-4 text-xs text-ink-3">загружаю полный паспорт из ValidationRun…</div>
              ) : data.fetchState === "error" ? (
                <div className="px-4 text-xs text-ink-3">
                  Паспорт не пришёл из БД{data.fetchError ? `: ${data.fetchError}` : ""}. Он записан в
                  ValidationRun — перезапусти прогон, чтобы подтянуть.
                </div>
              ) : data.hasPassport ? (
                <div className="px-4 text-xs text-ink-3">идёт загрузка полного паспорта…</div>
              ) : (
                <div className="px-4 text-xs text-ink-3">паспорт не создан</div>
              )}
            </div>
          </details>

          <ValidationChecksBlock checks={checks} />

          {data.summary ? (
            <details className="group mx-4 overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
              <summary className="cursor-pointer px-4 py-3 transition-colors hover:bg-primary-softer/50">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <ChevronRight size={14} strokeWidth={2} className="chev shrink-0 text-ink-3" aria-hidden="true" />
                    <span className="text-sm font-semibold text-ink">Сводка замечаний · синтезатор</span>
                  </div>
                  <span className="shrink-0 text-xs tabular-nums text-ink-2">цена: {formatCost(data.summary.cost)}</span>
                </div>
              </summary>
              <div className="border-t border-line px-4 py-3">
                <SummaryDetails summary={data.summary} />
              </div>
            </details>
          ) : null}
        </>
      )}
    </div>
  );
}
