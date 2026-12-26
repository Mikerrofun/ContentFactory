"use client";
// Вкладка «Статистика» User Studio (Этап 1): визуальный макет на статических
// мок-данных. Никаких запросов к БД/API — на Этапе 2 данные придут из /api/studio/stats.
import { useState } from "react";
import { MotionConfig } from "motion/react";
import { DemoBadge } from "../common/DemoBadge";
import { PillTabs, type PillTabOption } from "../common/PillTabs";
import { StudioPageHeader } from "../common/StudioPageHeader";
import { getStatsMock } from "../../mocks/stats.mock";
import type { StatsPeriod } from "../../model/stats.types";
import { InventorySection } from "./InventorySection";
import { KpiRow } from "./KpiRow";
import { QualitySection } from "./QualitySection";
import { ReliabilitySection } from "./ReliabilitySection";
import { ReservedSection } from "./ReservedSection";
import { SpendSection } from "./SpendSection";

const PERIOD_OPTIONS: ReadonlyArray<PillTabOption<StatsPeriod>> = [
  { id: "7d", label: "7 дней", hint: "Последняя неделя" },
  { id: "30d", label: "30 дней", hint: "Последний месяц" },
  { id: "90d", label: "90 дней", hint: "Последний квартал" },
];

export function StatsView() {
  const [period, setPeriod] = useState<StatsPeriod>("7d");
  const data = getStatsMock(period);

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-9">
        <StudioPageHeader
          eyebrow={
            <>
              <span>User Studio</span>
              <span aria-hidden="true" className="text-ink-3/60">
                ·
              </span>
              <DemoBadge />
            </>
          }
          title="Статистика конвейера"
          description="Деньги, скорость, надёжность и качество генераций за период. Ниже — зарезервированные слоты под метрики редакции и самообучения."
          aside={
            <PillTabs
              options={PERIOD_OPTIONS}
              value={period}
              onChange={setPeriod}
              ariaLabel="Период статистики"
            />
          }
        />

        <KpiRow kpi={data.kpi} periodLabel={data.periodLabel} />

        <SpendSection
          trend={data.trend}
          stepCosts={data.stepCosts}
          periodLabel={data.periodLabel}
          updatedLabel={data.updatedLabel}
        />

        <ReliabilitySection reliability={data.reliability} />
        <QualitySection quality={data.quality} />
        <InventorySection inventory={data.inventory} />
        <ReservedSection reserved={data.reserved} />
      </div>
    </MotionConfig>
  );
}
