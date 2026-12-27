// Форматирование чисел, цен ($ и центы) и длительностей для вкладок User Studio.
const intFormatter = new Intl.NumberFormat("ru-RU");

function formatEnNumber(value: number, digits: number): string {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

// Современный формат USD с $ спереди ($0.17, $0.056, $12.40) и защитой от обнуления
// малых положительных сумм (никогда не возвращает $0.00 / $0.000 для value > 0).
export function formatUsd(value: number, digits?: number): string {
  if (!Number.isFinite(value) || value === 0) return "$0.00";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);

  if (abs < 0.0001) return `${sign}<$0.0001`;
  if (abs < 0.001) return `${sign}$${formatEnNumber(abs, 4)}`;

  const resolvedDigits =
    abs < 0.1 ? Math.max(digits ?? 3, 3) : (digits ?? 2);
  return `${sign}$${formatEnNumber(abs, resolvedDigits)}`;
}

// Отображение шагов и мелких сумм в центах (17.0¢, 7.4¢, 5.6¢, 0.04¢).
export function formatCents(usdValue: number): string {
  if (!Number.isFinite(usdValue) || usdValue === 0) return "0¢";
  const cents = usdValue * 100;
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);

  if (abs < 0.01) return `${sign}<0.01¢`;
  if (abs < 0.1) return `${sign}${abs.toFixed(2)}¢`;
  if (abs < 100) return `${sign}${abs.toFixed(1)}¢`;
  return `${sign}${Math.round(abs)}¢`;
}

export function formatInt(value: number): string {
  return intFormatter.format(value);
}

export function formatPct(value: number, digits = 0): string {
  return `${value.toFixed(digits).replace(".", ",")}%`;
}

export function formatSignedPct(value: number): string {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toFixed(1).replace(".", ",")}%`;
}

export function formatScore(value: number): string {
  return value.toFixed(2).replace(".", ",");
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} с`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes} мин ${String(rest).padStart(2, "0")} с`;
}

export function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} мс` : `${(ms / 1000).toFixed(1).replace(".", ",")} с`;
}
