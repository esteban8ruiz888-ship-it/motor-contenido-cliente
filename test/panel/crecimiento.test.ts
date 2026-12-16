import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordSnapshot, upsertAccount, upsertPost } from "../../src/db/repo.ts";
import { listFollowerCounts, recordFollowerCount } from "../../src/growth/store.ts";
import { createPanelServer } from "../../src/panel/server.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";

const NOW = new Date("2026-11-20T15:00:00Z"); // 2026-11-20 in Bogotá
let db: Client;
let server: http.Server;
let port: number;
let root: string;
let brandDir: string;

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
/** Visible text of a page: tags removed, so "<strong>8.900</strong>" reads as 8.900. */
const text = (html: string): string => html.replace(/<[^>]+>/g, "");
function post(path: string, fields: Record<string, string>, headers: Record<string, string> = {}) {
  const body = new URLSearchParams(fields).toString();
  return request("POST", path, {
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), origin: `http://127.0.0.1:${port}`, ...headers },
  });
}
async function csrf(): Promise<string> {
  const m = /name="_csrf" value="([0-9a-f]+)"/.exec((await get("/crecimiento")).body);
  if (!m) throw new Error("no csrf");
  return m[1]!;
}

async function start(): Promise<void> {
  server = createPanelServer({ db, brandDir, outRoot: join(root, "out"), now: () => NOW, timeZone: "America/Bogota" });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
}

beforeEach(async () => {
  db = await memDb();
  root = await mkdtemp(join(tmpdir(), "crec-"));
  await mkdir(join(root, "out"), { recursive: true });
  brandDir = await tmpBrandDir();
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe("GET /crecimiento", () => {
  it("is in the nav as Crecimiento", async () => {
    await start();
    const { status, body } = await get("/crecimiento");
    expect(status).toBe(200);
    expect(body).toMatch(/<a href="\/crecimiento"[^>]*>Crecimiento<\/a>/);
    expect(body).toContain('<a href="/crecimiento" aria-current="page">Crecimiento</a>');
  });

  it("empty state: plain Spanish for each platform, the goal, and the TikTok form", async () => {
    await start();
    const { body } = await get("/crecimiento");
    expect(body).toContain("Todavía no hay datos de Instagram");
    expect(body).toContain("Todavía no hay datos de TikTok");
    expect(body).toContain("10.000");
    expect(body).toContain("Seguidores de TikTok hoy");
    expect(body).toContain("Todavía no hay publicaciones con envíos o guardados");
    expect(body).not.toContain("NaN");
    expect(body).not.toContain("undefined");
  });

  it("with readings: current, change, average, what is missing, the daily need and an accessible sparkline without script", async () => {
    await recordFollowerCount(db, "instagram", "2026-11-10", 1000);
    await recordFollowerCount(db, "instagram", "2026-11-13", 1070);
    await recordFollowerCount(db, "instagram", "2026-11-20", 1100);
    await start();
    const { body } = await get("/crecimiento");
    expect(body).toContain("1.100");
    expect(body).toContain("+30");
    expect(body).toContain("en 7 días");
    expect(text(body)).toContain("Te faltan 8.900");
    expect(text(body)).toContain("Necesitas 218 por día");
    expect(body).toContain("41 días");
    const svg = /<svg[^>]*class="spark"[\s\S]*?<\/svg>/.exec(body)?.[0] ?? "";
    expect(svg).toContain('role="img"');
    expect(svg).toMatch(/aria-label="[^"]*1\.000[^"]*1\.100/);
    expect(svg).toContain("<polyline");
    expect(svg).not.toContain("<script");
    expect(body).not.toContain("garantiz");
  });

  it("the goal and date come from carrusel.json", async () => {
    await writeFile(join(brandDir, "carrusel.json"), JSON.stringify({ growthGoal: { followers: 2000, by: "2026-12-20" } }));
    await recordFollowerCount(db, "instagram", "2026-11-20", 1100);
    await start();
    const { body } = await get("/crecimiento");
    expect(body).toContain("2.000");
    expect(text(body)).toContain("Te faltan 900");
    expect(text(body)).toContain("Necesitas 30 por día");
  });

  it("lists the posts that were sent and saved the most, labelled as a proxy", async () => {
    const own = await upsertAccount(db, { platform: "instagram", handle: "yo", isOwn: true, createdAt: 1 });
    const mk = async (ext: string, shares: number, saves: number) => {
      const id = await upsertPost(db, { accountId: own, platform: "instagram", externalId: ext, url: `https://www.instagram.com/reel/${ext}/`, caption: `Texto del post ${ext}\nsegunda línea`, publishedAt: 5, durationS: null, isPinned: false, firstSeenAt: 1 });
      await recordSnapshot(db, { postId: id, capturedAt: 10, ageBucket: null, views: 100, likes: 5, comments: 0, shares, saves, reach: 500 });
    };
    await mk("aaa", 1, 1);
    await mk("bbb", 9, 2);
    await mk("ccc", 0, 0);
    await start();
    const { body } = await get("/crecimiento");
    expect(body).toContain("Tus publicaciones que más seguidores trajeron");
    expect(body).toContain("Las que más se compartieron y guardaron");
    expect(body).toContain("Instagram no dice qué publicación trajo a cada seguidor");
    expect(body.indexOf("Texto del post bbb")).toBeGreaterThan(-1);
    expect(body.indexOf("Texto del post bbb")).toBeLessThan(body.indexOf("Texto del post aaa"));
    expect(body).not.toContain("Texto del post ccc");
    expect(body).toContain('href="https://www.instagram.com/reel/bbb/"');
  });
});

describe("POST /crecimiento/tiktok", () => {
  it("saves today's TikTok followers (CSRF protected) and the page shows them", async () => {
    await start();
    const token = await csrf();
    const res = await post("/crecimiento/tiktok", { _csrf: token, seguidores: "321" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/crecimiento");
    expect(await listFollowerCounts(db, "tiktok")).toEqual([{ day: "2026-11-20", count: 321 }]);
    expect((await get("/crecimiento")).body).toContain("321");
    await post("/crecimiento/tiktok", { _csrf: token, seguidores: "330" });
    expect(await listFollowerCounts(db, "tiktok")).toEqual([{ day: "2026-11-20", count: 330 }]);
  });

  it("rejects a missing or wrong token and a cross-origin post", async () => {
    await start();
    const token = await csrf();
    expect((await post("/crecimiento/tiktok", { seguidores: "5" })).status).toBe(403);
    expect((await post("/crecimiento/tiktok", { _csrf: "x".repeat(64), seguidores: "5" })).status).toBe(403);
    expect((await post("/crecimiento/tiktok", { _csrf: token, seguidores: "5" }, { origin: "http://evil.example" })).status).toBe(403);
    expect(await listFollowerCounts(db, "tiktok")).toEqual([]);
  });

  it("rejects numbers that are not whole and not negative, with a plain Spanish message", async () => {
    await start();
    const token = await csrf();
    for (const bad of ["", "abc", "-4", "1.5", "12abc", "99999999999"]) {
      const res = await post("/crecimiento/tiktok", { _csrf: token, seguidores: bad });
      expect(res.status).toBe(422);
      expect(res.body).toContain("número entero");
    }
    expect(await listFollowerCounts(db, "tiktok")).toEqual([]);
  });
});
