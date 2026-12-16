import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addSnapshot,
  attachScriptToPlan,
  getPlanByDate,
  saveCarousel,
  saveLearnedWeights,
  saveOutlier,
  savePlan,
  savePostMortem,
  saveScript,
  setOutlierLabels,
  upsertAccount,
  upsertPost,
} from "../../src/db/repo.ts";
import { createPanelServer } from "../../src/panel/server.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";

const NOW = new Date("2026-11-15T15:00:00Z");
const TZ = "America/Bogota";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const EVIL = "<script>alert('xss')</script>";

interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

let db: Client;
let brandDir: string;
let outRoot: string;
let server: http.Server;
let port: number;
let scriptId: string;
let carouselId: string;
let pmId: string;

function request(
  method: string,
  path: string,
  opts: { headers?: Record<string, string>; body?: string } = {},
): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, method, path, headers: { connection: "close", ...opts.headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    req.on("error", reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

const get = (path: string) => request("GET", path);

async function token(): Promise<string> {
  const page = await get(`/guiones/${scriptId}`);
  const m = /name="_csrf" value="([0-9a-f]+)"/.exec(page.body);
  if (!m) throw new Error("no csrf token in page");
  return m[1]!;
}

async function post(path: string, fields: Record<string, string>, headers: Record<string, string> = {}): Promise<Res> {
  const body = new URLSearchParams(fields).toString();
  return request("POST", path, {
    body,
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "content-length": String(Buffer.byteLength(body)),
      origin: `http://127.0.0.1:${port}`,
      ...headers,
    },
  });
}

beforeAll(async () => {
  db = await memDb();
  brandDir = await tmpBrandDir();
  const base = await mkdtemp(join(tmpdir(), "panel-out-"));
  outRoot = join(base, "out");
  await mkdir(outRoot);

  const accountId = await upsertAccount(db, { platform: "instagram", handle: "rival.uno", createdAt: 1 });
  const postId = await upsertPost(db, {
    accountId,
    platform: "instagram",
    externalId: "abc",
    url: "https://www.instagram.com/p/abc/",
    caption: `Mira esto ${EVIL}`,
    publishedAt: NOW.getTime() - 3 * 86_400_000,
    firstSeenAt: NOW.getTime() - 3 * 86_400_000,
  });
  await addSnapshot(db, { postId, capturedAt: NOW.getTime() - 1000, views: 9000, comments: 300 });
  await saveOutlier(db, {
    postId,
    x: 4.2,
    ratios: { comments: 4.2 },
    floorsMet: true,
    isMeme: false,
    reason: "Outlier: comentarios 4.2x la mediana",
    baselineN: 12,
    scoredAt: NOW.getTime() - 1000,
  });
  await setOutlierLabels(db, postId, { hookPattern: "list", format: "talking_head", angle: "tutorial", ctaType: "follow" }, NOW.getTime());

  await savePlan(db, {
    date: "2026-11-15",
    seed: "s",
    createdAt: NOW.getTime(),
    notes: [],
    items: [
      { slot: 1, pillarId: "herramientas-ia", kind: "remix", sourcePostId: postId, hookPattern: "list", format: "talking_head", angle: "tutorial", why: "porque si" },
      { slot: 2, pillarId: "herramientas-ia", kind: "original", hookPattern: "story", format: "screen", angle: "demo", why: "otro" },
    ],
  });
  const plan = await getPlanByDate(db, "2026-11-15");
  scriptId = await saveScript(db, {
    title: "Guion sobre agentes",
    bodyMd: "# Gancho\n\nTres **herramientas** con `claude`.\n\n- paso uno\n- paso dos",
    pillar: "herramientas-ia",
    hookPattern: "list",
    format: "talking_head",
    angle: "tutorial",
    ctaType: "follow",
    createdAt: NOW.getTime(),
  });
  await attachScriptToPlan(db, scriptId, plan!.id, 1);

  const carouselDir = join(outRoot, "2026-11-15-demo");
  await mkdir(carouselDir, { recursive: true });
  await writeFile(join(carouselDir, "slide-01.png"), PNG);
  await writeFile(join(carouselDir, "slide-02.png"), PNG);
  await writeFile(join(outRoot, "notas.txt"), "no png");
  await writeFile(join(outRoot, "..", "secreto.png"), PNG);
  carouselId = await saveCarousel(db, {
    title: "Carrusel de prueba",
    slidesJson: JSON.stringify([{ kind: "cover", heading: "Portada" }]),
    outDir: carouselDir,
    createdAt: NOW.getTime(),
  });

  await saveLearnedWeights(db, {
    computedAt: NOW.getTime(),
    ownPosts: 24,
    ownShare: 0.5,
    weights: { pillar: { "herramientas-ia": 1.5 } },
    reportMd: "# Reporte semanal\n\nGanó **herramientas-ia**.",
  });
  pmId = await savePostMortem(db, {
    postId,
    kind: "breakout",
    x: 4,
    bodyMd: "Cuerpo del post-mortem",
    proposedLessons: ["Abrir con el resultado concreto", "Evitar intros largas"],
    createdAt: NOW.getTime(),
  });

  server = createPanelServer({ db, brandDir, outRoot, now: () => NOW, timeZone: TZ });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
});

describe("GET pages", () => {
  it("/ shows today's plan, outliers, budget and brand kit status", async () => {
    const res = await get("/");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.body).toContain("Herramientas de IA");
    expect(res.body).toContain("Guion sobre agentes");
    expect(res.body).toContain(`/guiones/${scriptId}`);
    expect(res.body).toContain("rival.uno");
    expect(res.body).toContain("4.2");
    expect(res.body).toContain("0 / 40");
    expect(res.body).toContain("lessons.md");
  });

  it("/ says why a slot has no script", async () => {
    const res = await get("/");
    expect(res.body).toContain("Todavía sin guion");
  });

  it("/outliers lists outliers with labels, reason and a link to the post", async () => {
    const res = await get("/outliers");
    expect(res.status).toBe(200);
    expect(res.body).toContain("rival.uno");
    expect(res.body).toContain("talking_head");
    expect(res.body).toContain("Outlier: comentarios");
    expect(res.body).toContain('href="https://www.instagram.com/p/abc/"');
  });

  it("escapes a scraped caption on /outliers", async () => {
    const res = await get("/outliers");
    expect(res.body).not.toContain("<script>alert");
    expect(res.body).toContain("&lt;script&gt;alert(&#39;xss&#39;)");
  });

  it("/guiones and /guiones/:id", async () => {
    const list = await get("/guiones");
    expect(list.status).toBe(200);
    expect(list.body).toContain("Guion sobre agentes");
    expect(list.body).toContain("Borrador");
    const detail = await get(`/guiones/${scriptId}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toContain("<strong>herramientas</strong>");
    expect(detail.body).toContain("<code>claude</code>");
    expect(detail.body).toContain("Aprobar");
    expect(detail.body).toContain("Rechazar");
    expect(detail.body).toContain("talking_head");
  });

  it("/carruseles and /carruseles/:id show the slide PNGs", async () => {
    const list = await get("/carruseles");
    expect(list.status).toBe(200);
    expect(list.body).toContain("Carrusel de prueba");
    const detail = await get(`/carruseles/${carouselId}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toContain('src="/archivos/2026-11-15-demo/slide-01.png"');
    expect(detail.body).toContain('src="/archivos/2026-11-15-demo/slide-02.png"');
  });

  it("/aprendizaje shows the report, weights and post-mortem lessons with approve buttons", async () => {
    const res = await get("/aprendizaje");
    expect(res.status).toBe(200);
    expect(res.body).toContain("Reporte semanal");
    expect(res.body).toContain("1.5");
    expect(res.body).toContain("Abrir con el resultado concreto");
    expect(res.body).toContain(`/aprendizaje/post-mortems/${pmId}/lecciones/1/aprobar`);
    expect(res.body).toContain(`/aprendizaje/post-mortems/${pmId}/lecciones/2/aprobar`);
  });

  it("/lecciones renders brand/lessons.md read-only", async () => {
    const res = await get("/lecciones");
    expect(res.status).toBe(200);
    expect(res.body).toContain("Lessons");
    expect(res.body).not.toContain("<form");
  });
});

describe("POST protection", () => {
  it("rejects a POST without the CSRF token with 403", async () => {
    const res = await post(`/guiones/${scriptId}/estado`, { estado: "approved" });
    expect(res.status).toBe(403);
  });

  it("rejects a POST with a wrong token with 403", async () => {
    const res = await post(`/guiones/${scriptId}/estado`, { estado: "approved", _csrf: "0".repeat(64) });
    expect(res.status).toBe(403);
  });

  it("rejects a POST with a foreign Origin with 403 even with a valid token", async () => {
    const res = await post(`/guiones/${scriptId}/estado`, { estado: "approved", _csrf: await token() }, { origin: "http://evil.example" });
    expect(res.status).toBe(403);
  });

  it("rejects a POST with a foreign Host with 403", async () => {
    const res = await post(`/guiones/${scriptId}/estado`, { estado: "approved", _csrf: await token() }, { host: "evil.example" });
    expect(res.status).toBe(403);
  });

  it("rejects an oversized body", async () => {
    const res = await post(`/guiones/${scriptId}/estado`, { estado: "approved", _csrf: await token(), junk: "x".repeat(11_000) });
    expect(res.status).toBe(413);
  });
});

describe("script status changes", () => {
  beforeEach(async () => {
    await db.execute({ sql: "UPDATE scripts SET status = 'draft' WHERE id = ?", args: [scriptId] });
  });
  afterEach(async () => {
    await db.execute({ sql: "UPDATE scripts SET status = 'draft' WHERE id = ?", args: [scriptId] });
  });
  const status = async () => (await db.execute({ sql: "SELECT status FROM scripts WHERE id = ?", args: [scriptId] })).rows[0]?.status;

  it("draft -> approved -> filmed works and redirects back with 303", async () => {
    const t = await token();
    const a = await post(`/guiones/${scriptId}/estado`, { estado: "approved", _csrf: t });
    expect(a.status).toBe(303);
    expect(a.headers.location).toBe(`/guiones/${scriptId}`);
    expect(await status()).toBe("approved");
    const f = await post(`/guiones/${scriptId}/estado`, { estado: "filmed", _csrf: t });
    expect(f.status).toBe(303);
    expect(await status()).toBe("filmed");
  });

  it("draft -> rejected works", async () => {
    const res = await post(`/guiones/${scriptId}/estado`, { estado: "rejected", _csrf: await token() });
    expect(res.status).toBe(303);
    expect(await status()).toBe("rejected");
  });

  it("invalid transitions answer 409 and change nothing", async () => {
    const t = await token();
    expect((await post(`/guiones/${scriptId}/estado`, { estado: "filmed", _csrf: t })).status).toBe(409);
    expect((await post(`/guiones/${scriptId}/estado`, { estado: "published", _csrf: t })).status).toBe(409);
    expect((await post(`/guiones/${scriptId}/estado`, { estado: "nonsense", _csrf: t })).status).toBe(409);
    expect(await status()).toBe("draft");
    await post(`/guiones/${scriptId}/estado`, { estado: "rejected", _csrf: t });
    expect((await post(`/guiones/${scriptId}/estado`, { estado: "approved", _csrf: t })).status).toBe(409);
    expect(await status()).toBe("rejected");
  });

  it("unknown script id is 404", async () => {
    const res = await post("/guiones/nope/estado", { estado: "approved", _csrf: await token() });
    expect(res.status).toBe(404);
  });
});

describe("lesson approval", () => {
  it("appends the lesson to the temporary lessons file exactly once", async () => {
    const t = await token();
    const path = `/aprendizaje/post-mortems/${pmId}/lecciones/1/aprobar`;
    const first = await post(path, { _csrf: t });
    expect(first.status).toBe(303);
    expect(first.headers.location).toBe("/aprendizaje");
    const second = await post(path, { _csrf: t });
    expect(second.status).toBe(303);
    const text = await readFile(join(brandDir, "lessons.md"), "utf8");
    expect(text.split("Abrir con el resultado concreto")).toHaveLength(2);
    expect(text).not.toContain("Evitar intros largas");
  });

  it("an unknown lesson number is 404", async () => {
    const res = await post(`/aprendizaje/post-mortems/${pmId}/lecciones/9/aprobar`, { _csrf: await token() });
    expect(res.status).toBe(404);
  });
});

describe("static files", () => {
  it("serves a PNG from under outRoot", async () => {
    const res = await get("/archivos/2026-11-15-demo/slide-01.png");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("image/png");
  });

  it("refuses path traversal", async () => {
    for (const p of [
      "/archivos/..%2fsecreto.png",
      "/archivos/%2e%2e%2fsecreto.png",
      "/archivos/..%2f..%2fetc%2fpasswd.png",
      "/archivos/../secreto.png",
      "/archivos/2026-11-15-demo/..%2f..%2fsecreto.png",
    ]) {
      expect((await get(p)).status).toBe(404);
    }
  });

  it("refuses non-PNG files and missing files", async () => {
    expect((await get("/archivos/notas.txt")).status).toBe(404);
    expect((await get("/archivos/nada.png")).status).toBe(404);
  });
});

describe("hardening", () => {
  it("sets the security headers on every kind of response", async () => {
    for (const p of ["/", "/archivos/2026-11-15-demo/slide-01.png", "/no-existe"]) {
      const res = await get(p);
      expect(res.headers["content-security-policy"]).toBe(
        "default-src 'none'; img-src 'self'; font-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      );
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      // Not "no-referrer": under it browsers send `Origin: null` on same-origin form POSTs, which the origin check rejects.
      expect(res.headers["referrer-policy"]).toBe("same-origin");
    }
  });

  it("unknown routes are 404 and unsupported methods are 405", async () => {
    expect((await get("/no-existe")).status).toBe(404);
    expect((await get("/guiones/nope")).status).toBe(404);
    expect((await request("DELETE", "/")).status).toBe(405);
  });

  it("an internal error is a plain 500 without a stack trace", async () => {
    await db.execute("ALTER TABLE carousels RENAME TO carousels_old");
    try {
      const res = await get("/carruseles");
      expect(res.status).toBe(500);
      expect(res.body).not.toMatch(/at .*\.ts|SQLITE|carousels/);
    } finally {
      await db.execute("ALTER TABLE carousels_old RENAME TO carousels");
    }
  });
});
