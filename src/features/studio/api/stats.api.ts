// Чистый клиентский API-слой вкладки «Статистика» (без состояния и кэша).
import type {
  StatsDashboardPayload,
  StatsFilterState,
  StatsPromptComparePayload,
  StatsRunPreviewPayload,
  StatsRunsFilterState,
  StatsRunsPagePayload,
  UpdateStatisticsResult,
} from "../model/stats.types";

async function parseJsonOrThrow<T>(res: Response, fallbackMsg: string): Promise<T> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const errMsg =
      typeof body === "object" && body !== null && "error" in body && typeof (body as { error: unknown }).error === "string"
        ? (body as { error: string }).error
        : `${fallbackMsg} (HTTP ${res.status})`;
    throw new Error(errMsg);
  }
  return body as T;
}

function buildFilterSearchParams(filter: StatsFilterState): URLSearchParams {
  const sp = new URLSearchParams();
  sp.set("mode", filter.mode);
  sp.set("period", filter.period);
  if (filter.period === "custom") {
    if (filter.from) sp.set("from", filter.from);
    if (filter.to) sp.set("to", filter.to);
  }
  if (filter.mode !== "summary") {
    if (filter.pillar !== "all") sp.set("pillar", filter.pillar);
    if (filter.profile !== "all") sp.set("profile", filter.profile);
    if (filter.mode === "dev" && filter.includeCalibration) {
      sp.set("includeCalibration", "1");
    }
  }
  return sp;
}

// Шаг 1 цикла: запрос на сервер выполнить ленивую проверку маркеров и пересчёт грязных бакетов.
export async function requestStatisticsUpdate(forceRebuild = false): Promise<UpdateStatisticsResult> {
  const res = await fetch("/api/studio/stats/update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(forceRebuild ? { forceRebuild: true } : {}),
    cache: "no-store",
  });
  return parseJsonOrThrow<UpdateStatisticsResult>(res, "Не удалось обновить статистику");
}

// Шаг 3 цикла: запрос на получение готового среза дашборда.
export async function fetchStatsDashboard(filter: StatsFilterState): Promise<StatsDashboardPayload> {
  const sp = buildFilterSearchParams(filter);
  const res = await fetch(`/api/studio/stats/dashboard?${sp.toString()}`, {
    method: "GET",
    cache: "no-store",
  });
  return parseJsonOrThrow<StatsDashboardPayload>(res, "Не удалось загрузить дашборд статистики");
}

export async function fetchStatsRuns(
  filter: StatsFilterState,
  runsFilter: StatsRunsFilterState,
): Promise<StatsRunsPagePayload> {
  const sp = buildFilterSearchParams(filter);
  if (runsFilter.status !== "all") sp.set("status", runsFilter.status);
  if (runsFilter.errorCode !== "all") sp.set("errorCode", runsFilter.errorCode);
  if (runsFilter.promptConfigHash.trim()) sp.set("promptConfigHash", runsFilter.promptConfigHash.trim());
  if (runsFilter.search.trim()) sp.set("search", runsFilter.search.trim());
  sp.set("page", String(runsFilter.page));
  sp.set("limit", String(runsFilter.limit));

  const res = await fetch(`/api/studio/stats/runs?${sp.toString()}`, {
    method: "GET",
    cache: "no-store",
  });
  return parseJsonOrThrow<StatsRunsPagePayload>(res, "Не удалось загрузить реестр прогонов");
}

export async function fetchRunPreview(runId: string): Promise<StatsRunPreviewPayload> {
  const res = await fetch(`/api/studio/stats/runs/${encodeURIComponent(runId)}/preview`, {
    method: "GET",
    cache: "no-store",
  });
  return parseJsonOrThrow<StatsRunPreviewPayload>(res, "Не удалось загрузить предпросмотр прогона");
}

export async function fetchPromptCompare(
  hashA: string,
  hashB: string,
): Promise<StatsPromptComparePayload> {
  const sp = new URLSearchParams({ hashA, hashB });
  const res = await fetch(`/api/studio/stats/prompt-compare?${sp.toString()}`, {
    method: "GET",
    cache: "no-store",
  });
  return parseJsonOrThrow<StatsPromptComparePayload>(res, "Не удалось сравнить конфигурации промптов");
}
