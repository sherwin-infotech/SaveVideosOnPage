import { isAbortError, isAppError, isQuotaExceededError } from '@/shared/lib/errors';

export interface RetryPolicy {
  readonly maxAttempts: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
  readonly jitterRatio: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 500,
  maxDelayMs: 8_000,
  jitterRatio: 0.2,
};

/**
 * Exponential backoff with bounded jitter.
 *
 * `failedAttempt` is 1-based: the delay after the first failure uses the base
 * delay. Jitter prevents synchronised retries when many tabs recover at once.
 */
export function computeRetryDelay(
  failedAttempt: number,
  policy: RetryPolicy,
  random: () => number = Math.random,
): number {
  const attempt = Math.max(1, Math.floor(failedAttempt));
  const exponential = Math.min(
    policy.maxDelayMs,
    policy.baseDelayMs * 2 ** (attempt - 1),
  );
  const jitter = exponential * Math.max(0, policy.jitterRatio);
  const value = exponential - jitter + random() * jitter * 2;
  return Math.max(0, Math.round(value));
}

/** Only transient failures are retried. Storage, policy and integrity errors never are. */
export function isRetryableFailure(error: unknown): boolean {
  if (isQuotaExceededError(error) || isAbortError(error)) return false;
  if (isAppError(error)) {
    if (error.code === 'cancelled') return false;
    return error.retryable;
  }
  return false;
}
