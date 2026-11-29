// Переиспользуем общий withRetry (не дублируем).
export { withRetry, RetryableError, isRetryableStatus, isRetryableError } from "@/shared/lib/net/with-retry";
export type { WithRetryOptions } from "@/shared/lib/net/with-retry";