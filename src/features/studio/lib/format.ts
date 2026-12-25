// Форматирование чисел для вкладок User Studio (единый ru-RU стиль).
const usdFormatter = (digits: number) =>
  new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

const intFormatter = new Intl.NumberFormat("ru-RU");

export function formatUsd(value: number, digits = 2): string {
  return usdFormatter(digits).format(value);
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
