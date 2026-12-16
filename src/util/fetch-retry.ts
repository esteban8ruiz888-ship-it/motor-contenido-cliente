/**
 * fetch with a per-attempt timeout and a short retry on network errors and HTTP 5xx / 429.
 * Only for idempotent reads (and the notifier): never wrap the Instagram publish POSTs (media, media_publish)
 * with it, because a retried publish can post twice.
 */
export interface FetchRetryOptions {
  /** Per attempt. Defaults to 20 s. */
  timeoutMs?: number;
  /** Extra attempts after the first. Defaults to 2. */
  retries?: number;
  /** Wait before each retry, by retry number. Defaults to 2 s, then 5 s. */
  backoffMs?: readonly number[];
  /** Injectable so tests never wait. */
  sleep?: (ms: number) => Promise<void>;
}

export const DEFAULT_FETCH_TIMEOUT_MS = 20_000;
const DEFAULT_BACKOFF_MS = [2_000, 5_000] as const;

const isRetryableStatus = (status: number): boolean => status >= 500 || status === 429;

export function retryingFetch(base: typeof fetch, opts: FetchRetryOptions = {}): typeof fetch {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const retries = opts.retries ?? 2;
  const backoff = opts.backoffMs ?? DEFAULT_BACKOFF_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
      const last = attempt >= retries;
      try {
        const res = await base(input, { ...init, signal });
        if (last || !isRetryableStatus(res.status)) return res;
        await res.body?.cancel().catch(() => undefined);
      } catch (err) {
        // A caller's own abort is final; only network errors and our timeout are retried.
        if (last || init?.signal?.aborted) throw err;
      }
      await sleep(backoff[Math.min(attempt, backoff.length - 1)] ?? 0);
    }
  }) as typeof fetch;
}
