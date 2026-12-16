import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createR2Storage, r2ConfigFromEnv } from "../../src/publish/r2.ts";

const NOW = new Date("2026-11-19T12:00:00Z");
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "r2-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});
async function fileOf(content: string): Promise<{ path: string; size: number }> {
  const path = join(dir, "f.bin");
  await writeFile(path, content);
  return { path, size: Buffer.byteLength(content) };
}
async function drain(body: unknown): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of body as AsyncIterable<Buffer>) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks).toString();
}
const cfg = { accountId: "acc123", accessKeyId: "AKID", secretAccessKey: "SECRET-VALUE", bucket: "motor" };

function fakeFetch(status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(status === 204 ? null : "", { status });
  }) as typeof fetch;
  return { calls, impl };
}

describe("createR2Storage", () => {
  it("PUTs the bytes signed to the account endpoint, path style", async () => {
    const f = fakeFetch();
    const r2 = createR2Storage({ ...cfg, fetchImpl: f.impl, now: () => NOW });
    await r2.put("abc.mp4", await fileOf("video"), "video/mp4");
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe("https://acc123.r2.cloudflarestorage.com/motor/abc.mp4");
    const init = f.calls[0]!.init;
    expect(init.method).toBe("PUT");
    const h = init.headers as Record<string, string>;
    expect(h["content-type"]).toBe("video/mp4");
    expect(h.authorization).toContain("Credential=AKID/20261119/auto/s3/aws4_request");
    expect(h["x-amz-content-sha256"]).toBe("UNSIGNED-PAYLOAD");
    expect(h["content-length"]).toBe("5");
    expect(init.body).toBeInstanceOf(Readable);
    expect((init as RequestInit & { duplex?: string }).duplex).toBe("half");
    expect(await drain(init.body)).toBe("video");
  });

  it("streams the file with an explicit content-length instead of loading it in memory (real fetch, loopback server)", async () => {
    const seen: { headers: http.IncomingHttpHeaders; body: string; url: string }[] = [];
    const srv = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        seen.push({ headers: req.headers, body: Buffer.concat(chunks).toString(), url: req.url ?? "" });
        res.writeHead(200).end();
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    try {
      const port = (srv.address() as AddressInfo).port;
      const r2 = createR2Storage({ ...cfg, endpoint: `http://127.0.0.1:${port}`, now: () => NOW });
      const payload = "x".repeat(300_000);
      await r2.put("big.mp4", await fileOf(payload), "video/mp4");
      expect(seen).toHaveLength(1);
      expect(seen[0]!.url).toBe("/motor/big.mp4");
      expect(seen[0]!.headers["content-length"]).toBe("300000");
      expect(seen[0]!.headers["transfer-encoding"]).toBeUndefined();
      expect(seen[0]!.headers.authorization).toContain("SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date");
      expect(seen[0]!.body).toBe(payload);
    } finally {
      srv.closeAllConnections();
      await new Promise<void>((r) => srv.close(() => r()));
    }
  });

  it("cancels the response body of PUT and DELETE so connections are released", async () => {
    let cancels = 0;
    const impl = (async () => ({ ok: true, status: 200, body: { cancel: async () => void cancels++ } })) as unknown as typeof fetch;
    const r2 = createR2Storage({ ...cfg, fetchImpl: impl, now: () => NOW });
    await r2.put("k.mp4", await fileOf("v"), "video/mp4");
    await r2.delete("k.mp4");
    expect(cancels).toBe(2);
  });

  it("cancels the body on failures too", async () => {
    let cancels = 0;
    const impl = (async () => ({ ok: false, status: 500, body: { cancel: async () => void cancels++ } })) as unknown as typeof fetch;
    const r2 = createR2Storage({ ...cfg, fetchImpl: impl, now: () => NOW });
    await expect(r2.put("k.mp4", await fileOf("v"), "video/mp4")).rejects.toThrow(/500/);
    expect(cancels).toBe(1);
  });

  it("DELETEs signed and treats 404 as already gone", async () => {
    const ok = fakeFetch(204);
    await createR2Storage({ ...cfg, fetchImpl: ok.impl, now: () => NOW }).delete("k.mp4");
    expect(ok.calls[0]!.init.method).toBe("DELETE");
    const gone = fakeFetch(404);
    await expect(createR2Storage({ ...cfg, fetchImpl: gone.impl, now: () => NOW }).delete("k.mp4")).resolves.toBeUndefined();
  });

  it("fails with the status only, never the secret or a URL query", async () => {
    const f = fakeFetch(403);
    const r2 = createR2Storage({ ...cfg, fetchImpl: f.impl, now: () => NOW });
    const err = await r2.put("k", await fileOf("x"), "video/mp4").catch((e: Error) => e);
    expect(String((err as Error).message)).toContain("403");
    expect(String((err as Error).message)).not.toContain("SECRET-VALUE");
  });

  it("presigns a GET that lasts at most one hour", () => {
    const r2 = createR2Storage({ ...cfg, fetchImpl: fakeFetch().impl, now: () => NOW });
    const url = r2.presignGet("k.mp4", 600);
    expect(url).toMatch(/^https:\/\/acc123\.r2\.cloudflarestorage\.com\/motor\/k\.mp4\?X-Amz-Algorithm=AWS4-HMAC-SHA256/);
    expect(url).toContain("X-Amz-Expires=600");
    expect(url).not.toContain("SECRET-VALUE");
    expect(() => r2.presignGet("k.mp4", 3601)).toThrow(/hora|1 h/i);
  });

  it("rejects keys that could escape the bucket", async () => {
    const r2 = createR2Storage({ ...cfg, fetchImpl: fakeFetch().impl, now: () => NOW });
    await expect(r2.put("../x", await fileOf("x"), "video/mp4")).rejects.toThrow(/clave/i);
    expect(() => r2.presignGet("a/b", 60)).toThrow(/clave/i);
  });
});

describe("r2ConfigFromEnv", () => {
  it("lists exactly which variables are missing", () => {
    const r = r2ConfigFromEnv({ R2_ACCOUNT_ID: "a", R2_BUCKET: "b" });
    expect(r).toEqual({ ok: false, missing: ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"] });
  });
  it("returns the config when all are set", () => {
    const r = r2ConfigFromEnv({ R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET: "b" });
    expect(r).toEqual({ ok: true, config: { accountId: "a", accessKeyId: "k", secretAccessKey: "s", bucket: "b" } });
  });
});
