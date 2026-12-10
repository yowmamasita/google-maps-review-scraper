import { HttpStatusError, PageFetchError, ResponseFormatError } from "./errors.js";

export interface RetryOptions {
  /** Total tries per page, the first one included. Default 5. */
  attempts?: number;
  /** Backoff base: the cap before attempt n+1 is `baseDelayMs * 2^(n-1)`. Default 1000. */
  baseDelayMs?: number;
  /** Upper bound for a single wait. Default 30000. */
  maxDelayMs?: number;
  /** Per-request timeout in milliseconds (connect and body). Default 30000. */
  timeoutMs?: number;
  /** Called before each wait; useful for logging retries. */
  onRetry?: (info: { attempt: number; delayMs: number; error: unknown }) => void;
  /** Injected for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Injected for tests; must return a number in [0, 1). */
  random?: () => number;
}

export const DEFAULT_RETRY = {
  attempts: 5,
  baseDelayMs: 1000,
  maxDelayMs: 30_000,
  timeoutMs: 30_000,
} as const;

const realSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * Whether a failed page request is worth trying again: network errors and
 * timeouts (impit throws plain `Error`s for both), HTTP 429 and HTTP 5xx.
 */
export function isRetryable(error: unknown): boolean {
  if (error instanceof HttpStatusError) return error.status === 429 || error.status >= 500;
  return !(error instanceof ResponseFormatError);
}

/**
 * Exponential backoff with "equal jitter": half of the capped delay is fixed,
 * the other half random, so retries from many workers spread out but never
 * collapse to zero.
 */
export function backoffDelay(attempt: number, baseDelayMs: number, maxDelayMs: number, random: () => number): number {
  const cap = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
  return Math.round(cap / 2 + random() * (cap / 2));
}

/**
 * Run `fn` (one page request) until it succeeds, fails permanently, or runs
 * out of attempts. Every failure is reported as a `PageFetchError`.
 *
 * @param fn      - The request; receives the per-request timeout.
 * @param options - Retry tuning, see `RetryOptions`.
 * @param cursor  - The page token being fetched, carried on the error.
 */
export async function withRetry<T>(
  fn: (timeoutMs: number) => Promise<T>,
  options: RetryOptions = {},
  cursor: string | null = null,
): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? DEFAULT_RETRY.attempts);
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_RETRY.baseDelayMs;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_RETRY.maxDelayMs;
  const timeoutMs = options.timeoutMs ?? DEFAULT_RETRY.timeoutMs;
  const sleep = options.sleep ?? realSleep;
  const random = options.random ?? Math.random;

  for (let attempt = 1; ; attempt++) {
    try {
      return await fn(timeoutMs);
    } catch (error) {
      const retryable = isRetryable(error);
      if (!retryable || attempt >= attempts) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new PageFetchError(`Page fetch failed after ${attempt} attempt(s): ${reason}`, {
          attempts: attempt,
          status: error instanceof HttpStatusError ? error.status : null,
          retryable,
          cursor,
          cause: error,
        });
      }
      const delayMs = backoffDelay(attempt, baseDelayMs, maxDelayMs, random);
      options.onRetry?.({ attempt, delayMs, error });
      await sleep(delayMs);
    }
  }
}
