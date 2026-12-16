import { describe, expect, it } from "vitest";
import { retryingFetch } from "../../src/util/fetch-retry.ts";

const ok = () => new Response("{}", { status: 200 });
const status = (n: number) => new Response("x", { status: n });

function scripted(steps: (() => Response | Promise<Response>)[]) {
  const calls: { url: string; signal: AbortSignal | null | undefined }[] = [];
  let i = 0;
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), signal: init?.signal });
    const step = steps[Math.min(i++, steps.length - 1)]!;
    return step();
  }) as typeof fetch;
  return { impl, calls };
}

describe("retryingFetch", () => {
  it("retries a network error and a 5xx/429 up to 2 times with 2 s then 5 s backoff", async () => {
    const waits: number[] = [];
    const s = scripted([() => Promise.reject(new TypeError("fetch failed")), () => status(503), ok]);
    const f = retryingFetch(s.impl, { sleep: async (ms) => void waits.push(ms) });
    const res = await f("https://x.test/a", { method: "GET" });
    expect(res.status).toBe(200);
    expect(s.calls).toHaveLength(3);
    expect(waits).toEqual([2000, 5000]);
  });

  it("gives up after 2 retries: returns the last 5xx answer, or throws the last network error", async () => {
    const a = scripted([() => status(429)]);
    expect((await retryingFetch(a.impl, { sleep: async () => {} })("https://x.test")).status).toBe(429);
    expect(a.calls).toHaveLength(3);
    const b = scripted([() => Promise.reject(new TypeError("down"))]);
    await expect(retryingFetch(b.impl, { sleep: async () => {} })("https://x.test")).rejects.toThrow("down");
    expect(b.calls).toHaveLength(3);
  });

  it("never retries a 4xx (other than 429) or a 2xx", async () => {
    const s = scripted([() => status(400)]);
    expect((await retryingFetch(s.impl, { sleep: async () => {} })("https://x.test")).status).toBe(400);
    expect(s.calls).toHaveLength(1);
  });

  it("gives every attempt a timeout signal (20 s by default) that aborts a hung request", async () => {
    const s = scripted([ok]);
    await retryingFetch(s.impl, { sleep: async () => {} })("https://x.test");
    expect(s.calls[0]!.signal).toBeInstanceOf(AbortSignal);
    const hang = (async (_u: unknown, init?: RequestInit) =>
      new Promise<Response>((_r, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as typeof fetch;
    await expect(retryingFetch(hang, { timeoutMs: 5, retries: 0, sleep: async () => {} })("https://x.test")).rejects.toThrow();
  });
});
