import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveScript, setScriptStatus } from "../../src/db/repo.ts";
import { createPanelServer } from "../../src/panel/server.ts";
import { getTikTokUpload } from "../../src/publish/store.ts";
import { renderScriptMd } from "../../src/scripting/schema.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";
import { validScript } from "../scripting/helpers.ts";

const NOW = new Date("2026-11-19T15:00:00Z");
let db: Client;
let server: http.Server;
let port: number;
let root: string;

const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(1000, 7)]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 9)]);

function request(method: string, path: string, opts: { headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers: { connection: "close", ...opts.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}
const get = (path: string) => request("GET", path);
function post(path: string, fields: Record<string, string>, headers: Record<string, string> = {}) {
  const body = new URLSearchParams(fields).toString();
  return request("POST", path, {
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), origin: `http://127.0.0.1:${port}`, ...headers },
  });
}
async function csrf(path: string): Promise<string> {
  const m = /name="_csrf" value="([0-9a-f]+)"/.exec((await get(path)).body);
  if (!m) throw new Error("no csrf");
  return m[1]!;
}

async function reel(opts: { final?: boolean; cover?: boolean } = { final: true }): Promise<string> {
  const s = validScript();
  const id = await saveScript(db, { title: s.title, bodyMd: renderScriptMd(s), pillar: s.pillar, createdAt: NOW.getTime() });
  await setScriptStatus(db, id, "approved");
  await setScriptStatus(db, id, "filmed");
  await mkdir(join(root, "out", "edit", id), { recursive: true });
  if (opts.final) await writeFile(join(root, "out", "edit", id, "FINAL.mp4"), mp4);
  if (opts.cover) await writeFile(join(root, "out", "edit", id, "PORTADA.jpg"), jpeg);
  return id;
}

beforeEach(async () => {
  db = await memDb();
  root = await mkdtemp(join(tmpdir(), "tiktok-"));
  await mkdir(join(root, "out"), { recursive: true });
  const brandDir = await tmpBrandDir();
  server = createPanelServer({ db, brandDir, outRoot: join(root, "out"), now: () => NOW, timeZone: "America/Bogota", takesRoot: join(root, "data", "takes"), exportRoot: join(root, "out", "edit") });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe("TikTok section of the reel publish page", () => {
  it("offers the same FINAL.mp4 as a download, a short caption with a copy button, and the not-yet-uploaded button", async () => {
    const id = await reel({ final: true });
    const res = await get(`/publicar/reel/${id}`);
    expect(res.status).toBe(200);
    expect(res.body).toContain("TikTok");
    expect(res.body).toContain(`<a href="/final/${id}" download="tiktok-${id}.mp4">`);
    expect(res.body).toContain('id="tiktok-caption"');
    expect(res.body).toContain('data-copy="tiktok-caption"');
    expect(res.body).toContain("Copiar texto");
    expect(res.body).toContain("Ya lo subí a TikTok");
    expect(res.body).not.toContain("Subido a TikTok");
    expect(res.body).not.toContain(`href="/portada/${id}" download="tiktok-portada`);
    // the copy script runs under the response nonce
    const nonce = /<script nonce="([^"]+)">/.exec(res.body)?.[1];
    expect(nonce).toBeTruthy();
    expect(res.headers["content-security-policy"]).toContain(`'nonce-${nonce}'`);
  });

  it("the TikTok caption is the hook and the keyword ask, not the whole Instagram caption", async () => {
    const id = await reel({ final: true });
    const body = (await get(`/publicar/reel/${id}`)).body;
    const tiktok = /<textarea[^>]*id="tiktok-caption"[^>]*>([\s\S]*?)<\/textarea>/.exec(body)?.[1] ?? "";
    expect(tiktok.startsWith(validScript().hook)).toBe(true);
    expect(tiktok).not.toContain(validScript().sections.solucion.slice(0, 30));
    expect(tiktok.length).toBeLessThan(400);
  });

  it("links the cover download only when PORTADA.jpg exists", async () => {
    const id = await reel({ final: true, cover: true });
    const body = (await get(`/publicar/reel/${id}`)).body;
    expect(body).toContain(`<a href="/portada/${id}" download="tiktok-portada-${id}.jpg">`);
  });

  it("is not offered without a final video", async () => {
    const id = await reel({ final: false });
    const body = (await get(`/publicar/reel/${id}`)).body;
    expect(body).not.toContain("Ya lo subí a TikTok");
  });

  it("'Ya lo subí a TikTok' needs the CSRF token, records once, and the page then says it was uploaded", async () => {
    const id = await reel({ final: true });
    const token = await csrf(`/publicar/reel/${id}`);
    expect((await post(`/publicar/reel/${id}/tiktok`, { _csrf: "bad" })).status).toBe(403);
    expect(await getTikTokUpload(db, id)).toBeNull();
    const ok = await post(`/publicar/reel/${id}/tiktok`, { _csrf: token });
    expect(ok.status).toBe(303);
    expect(ok.headers.location).toBe(`/publicar/reel/${id}`);
    const first = await getTikTokUpload(db, id);
    expect(first).toBe(NOW.getTime());
    await post(`/publicar/reel/${id}/tiktok`, { _csrf: token });
    expect(await getTikTokUpload(db, id)).toBe(first);
    const body = (await get(`/publicar/reel/${id}`)).body;
    expect(body).toContain("Subido a TikTok ✓");
    expect(body).not.toContain("Ya lo subí a TikTok");
  });

  it("rejects a cross-origin POST and an unknown script", async () => {
    const id = await reel({ final: true });
    const token = await csrf(`/publicar/reel/${id}`);
    expect((await post(`/publicar/reel/${id}/tiktok`, { _csrf: token }, { origin: "http://evil.example" })).status).toBe(403);
    expect((await post(`/publicar/reel/nope/tiktok`, { _csrf: token })).status).toBe(404);
  });
});
