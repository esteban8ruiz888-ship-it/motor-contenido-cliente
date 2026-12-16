import { describe, expect, it } from "vitest";
import { createTelegramNotifier, TELEGRAM_MAX_CHARS } from "../../src/notify/telegram.ts";

const TOKEN = "123456:SECRET-token_abc";

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(respond: (call: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} };
    calls.push(call);
    return respond(call, calls.length);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const okResponse = () => new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
const bodyOf = (c: Call) => JSON.parse(String(c.init.body)) as Record<string, unknown>;

describe("createTelegramNotifier", () => {
  it("posts plain text to sendMessage for the right chat", async () => {
    const { calls, fetchImpl } = fakeFetch(okResponse);
    const n = createTelegramNotifier({ token: TOKEN, chatId: "-100200", fetchImpl });
    await n.send({ title: "Resumen", body: "Hola" });
    expect(n.name).toBe("telegram");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(calls[0]?.init.method).toBe("POST");
    const body = bodyOf(calls[0]!);
    expect(body).toEqual({ chat_id: "-100200", text: "Resumen\n\nHola" });
    expect(body).not.toHaveProperty("parse_mode");
  });

  it("splits long messages into chunks of at most 4000 characters, in order", async () => {
    const { calls, fetchImpl } = fakeFetch(okResponse);
    const n = createTelegramNotifier({ token: TOKEN, chatId: "1", fetchImpl });
    const line = "x".repeat(99);
    const body = Array.from({ length: 120 }, () => line).join("\n");
    await n.send({ title: "T", body });
    expect(calls.length).toBeGreaterThan(2);
    const texts = calls.map((c) => String(bodyOf(c).text));
    for (const t of texts) expect(t.length).toBeLessThanOrEqual(TELEGRAM_MAX_CHARS);
    expect(texts.join("\n")).toBe(`T\n\n${body}`);
  });

  it("hard-splits a single line longer than the limit", async () => {
    const { calls, fetchImpl } = fakeFetch(okResponse);
    const n = createTelegramNotifier({ token: TOKEN, chatId: "1", fetchImpl });
    await n.send({ title: "T", body: "y".repeat(9000) });
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const c of calls) expect(String(bodyOf(c).text).length).toBeLessThanOrEqual(TELEGRAM_MAX_CHARS);
  });

  it("redacts the token from a failed response", async () => {
    const { fetchImpl } = fakeFetch(
      () =>
        new Response(JSON.stringify({ ok: false, description: `Unauthorized for bot${TOKEN}` }), { status: 401 }),
    );
    const n = createTelegramNotifier({ token: TOKEN, chatId: "1", fetchImpl });
    const err = await n.send({ title: "T", body: "b" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    const text = `${(err as Error).message} ${(err as Error).stack ?? ""}`;
    expect(text).toContain("401");
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("SECRET-token_abc");
  });

  it("redacts the token from a network error that echoes the URL", async () => {
    const { fetchImpl } = fakeFetch(() => {
      throw new TypeError(`fetch failed: https://api.telegram.org/bot${TOKEN}/sendMessage`);
    });
    const n = createTelegramNotifier({ token: TOKEN, chatId: "1", fetchImpl, retry: { sleep: async () => {} } });
    const err = await n.send({ title: "T", body: "b" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain("SECRET-token_abc");
    expect((err as Error).message).toContain("<token>");
    expect((err as Error).cause).toBeUndefined();
  });

  it("fails when Telegram answers 200 with ok:false", async () => {
    const { fetchImpl } = fakeFetch(() => new Response(JSON.stringify({ ok: false, description: "bad chat" }), { status: 200 }));
    const n = createTelegramNotifier({ token: TOKEN, chatId: "1", fetchImpl });
    await expect(n.send({ title: "T", body: "b" })).rejects.toThrow(/bad chat/);
  });
});

describe("telegram network resilience", () => {
  it("retries a network error and a 5xx, then delivers", async () => {
    const { fetchImpl, calls } = fakeFetch((_c, n) => {
      if (n === 1) throw new TypeError("fetch failed");
      if (n === 2) return new Response("{}", { status: 500 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const n = createTelegramNotifier({ token: TOKEN, chatId: "1", fetchImpl, retry: { sleep: async () => {} } });
    await n.send({ title: "T", body: "b" });
    expect(calls).toHaveLength(3);
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });
});
