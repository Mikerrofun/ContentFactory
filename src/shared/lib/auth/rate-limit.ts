// Простой in-memory лимитер попыток входа (без БД): защищает от перебора пароля
// в пределах одного инстанса процесса.
const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 10;

interface AttemptBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, AttemptBucket>();

export function consumeLoginAttempt(key: string, nowMs: number = Date.now()): boolean {
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= nowMs) {
    buckets.set(key, { count: 1, resetAt: nowMs + WINDOW_MS });
    return true;
  }
  if (bucket.count >= MAX_FAILED_ATTEMPTS) return false;
  bucket.count += 1;
  return true;
}

export function resetLoginAttempts(key: string): void {
  buckets.delete(key);
}
