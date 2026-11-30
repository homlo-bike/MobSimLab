/**
 * Thrown by one attempt of `withRetries` to say that the request may be tried again (the service was busy, did
 * not answer in time or the connection failed). `error` is what the caller gets when every attempt fails.
 */
export class TryAgain<E extends Error> {
  constructor(readonly error: E) {}
}

/** How a provider client retries: the waits before the second, third… attempt, and how it waits. */
export interface RetryOptions {
  backoffMs: readonly number[];
  sleep: (ms: number) => Promise<void>;
}

/**
 * Purpose: the retry rule every provider of the outbound gateway follows (ADR-0017), in one place: a first
 * attempt at once, then one more after each wait in `backoffMs`, each wait lengthened by up to half at random
 * (jitter, so many requests do not come back at the same moment).
 * Inputs: the provider's settings and one attempt, which returns the answer, throws `TryAgain` when another
 * attempt may help, or throws anything else to give up at once. `jitter: false` waits the exact times.
 * Output: the first answer. Throws the last attempt's `TryAgain` error when all fail.
 */
export async function withRetries<T>(
  o: RetryOptions,
  attempt: () => Promise<T>,
  { jitter = true }: { jitter?: boolean } = {},
): Promise<T> {
  let last: Error | null = null;
  for (const backoff of [0, ...o.backoffMs]) {
    if (backoff) await o.sleep(jitter ? backoff + Math.random() * (backoff / 2) : backoff);
    try {
      return await attempt();
    } catch (e) {
      if (!(e instanceof TryAgain)) throw e;
      last = e.error as Error;
    }
  }
  throw last ?? new Error("no attempt was made");
}
