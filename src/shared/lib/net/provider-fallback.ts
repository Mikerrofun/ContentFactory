import type { ProviderRoute } from "@/config/model-registry";
import { withRetry, type WithRetryOptions } from "./with-retry";

export interface ProviderAttempt<T> {
  value: T;
  provider: string;
}

export interface RunProviderFallbackOptions {
  model: string;
  provider?: ProviderRoute;
  signal?: AbortSignal;
  validate?: (value: unknown) => boolean;
  retryAttempts?: number;
  backoffMs?: number;
}

/**
 * Пробует провайдеров одной модели по одному.
 *
 * OpenRouter с `provider.order=[a, b]` сам переключает провайдера только когда
 * первый недоступен до генерации. Если провайдер вернул HTTP 200, но ответ
 * пустой или не проходит проверку вызывающего кода, OpenRouter считает запрос
 * выполненным. Поэтому здесь каждый провайдер вызывается отдельным запросом
 * с `order=[provider]`: плохой ответ сразу ведёт к следующему провайдеру ТОЙ ЖЕ
 * модели, а не к следующей модели и не к повторам того же провайдера.
 */
export async function runProviderFallback<T>(
  call: (provider: string) => Promise<T>,
  opts: RunProviderFallbackOptions,
): Promise<ProviderAttempt<T>> {
  const providers = opts.provider?.order.filter(Boolean) ?? [];
  const attempts = opts.retryAttempts ?? 1;
  const errors: Array<{ provider: string; error: Error }> = [];

  const providersToTry = providers.length > 0 ? providers : [""];

  for (const provider of providersToTry) {
    if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");

    const retryOptions: WithRetryOptions = {
      attempts,
      backoffMs: opts.backoffMs,
      signal: opts.signal,
    };

    try {
      const value = await withRetry(() => call(provider), retryOptions);
      if (opts.validate && !opts.validate(value)) {
        throw new Error(`ответ провайдера ${provider || "без провайдера"} не прошёл проверку`);
      }
      return { value, provider };
    } catch (err) {
      if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const error = err instanceof Error ? err : new Error(String(err));
      errors.push({ provider, error });
      console.warn(
        `[provider-fallback] ${opts.model} провайдер ${provider || "—"} не дал валидного ответа: ${error.message.slice(0, 200)}`,
      );
    }
  }

  const last = errors[errors.length - 1];
  if (!last) throw new Error(`provider-fallback: нет провайдеров для модели ${opts.model}`);
  throw last.error;
}

/** Один провайдер из маршрута: allow_fallbacks сохраняется, order сужается до одного слага. */
export function singleProviderRoute(route: ProviderRoute | undefined, provider: string): ProviderRoute | undefined {
  if (!route || !provider) return route;
  return { order: [provider], allow_fallbacks: route.allow_fallbacks };
}
