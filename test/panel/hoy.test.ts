import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { attachScriptToPlan, getPlanByDate, getScript, saveCarousel, savePlan, saveScript, setScriptStatus } from "../../src/db/repo.ts";
import { createPanelServer } from "../../src/panel/server.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";

const NOW = new Date("2026-11-15T15:00:00Z");
const TZ = "America/Bogota";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

let db: Client;
let server: http.Server;
let port: number;
let root: string;
let brandDir: string;
let planId: string;

function request(method: string, path: string, opts: { headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers: { connection: "close", ...opts.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

const get = (path: string) => request("GET", path);

async function csrf(): Promise<string> {
  const m = /name="_csrf" value="([0-9a-f]+)"/.exec((await get("/")).body);
  if (!m) throw new Error("no csrf token on /");
  return m[1]!;
}

async function slotScript(slot: number, title: string, pillar: string): Promise<string> {
  const id = await saveScript(db, { title, bodyMd: "# t", pillar, createdAt: NOW.getTime() });
  await attachScriptToPlan(db, id, planId, slot);
  return id;
}

async function start(): Promise<void> {
  brandDir = await tmpBrandDir();
  await copyFile(join(import.meta.dirname, "..", "fixtures", "brand", "complete", "audiencia.md"), join(brandDir, "audiencia.md"));
  server = createPanelServer({ db, brandDir, outRoot: join(root, "out"), now: () => NOW, timeZone: TZ });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
}

beforeEach(async () => {
  db = await memDb();
  root = await mkdtemp(join(tmpdir(), "hoy-"));
  await mkdir(join(root, "out"), { recursive: true });
  await savePlan(db, {
    date: "2026-11-15",
    seed: "s",
    createdAt: NOW.getTime(),
    notes: [],
    items: [
      { slot: 1, pillarId: "herramientas-ia", kind: "original", hookPattern: "list", format: "talking_head", angle: "tutorial", why: "a" },
      { slot: 2, pillarId: "negocio-ia", kind: "original", hookPattern: "story", format: "screen", angle: "demo", why: "b" },
    ],
  });
  planId = (await getPlanByDate(db, "2026-11-15"))!.id;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe("script detail shows the kind of video", () => {
  it("shows style and awareness when the plan item has them, nothing when it does not", async () => {
    await savePlan(db, {
      date: "2026-11-14", seed: "t", createdAt: NOW.getTime(), notes: [],
      items: [{ slot: 1, pillarId: "herramientas-ia", kind: "original", hookPattern: "list", format: "talking_head", angle: "tutorial", awareness: "unaware", videoStyle: "quick", why: "x" }],
    });
    const newer = (await getPlanByDate(db, "2026-11-14"))!.id;
    const withBrief = await saveScript(db, { title: "Con brief", bodyMd: "# t", pillar: "herramientas-ia", createdAt: NOW.getTime() });
    await attachScriptToPlan(db, withBrief, newer, 1);
    const old = await slotScript(1, "Sin brief", "herramientas-ia");
    await start();
    const a = await get(`/guiones/${withBrief}`);
    expect(a.body).toContain("Video rápido · para quien aún no sabe que tiene el problema");
    const b = await get(`/guiones/${old}`);
    expect(b.status).toBe(200);
    expect(b.body).not.toContain("Video rápido");
    expect(b.body).not.toContain("para quien");
  });
});

describe("script detail shows the audience, the angle and the mix", () => {
  it("adds the audience name, the sales angle and the mix to the label", async () => {
    await savePlan(db, {
      date: "2026-11-14", seed: "t", createdAt: NOW.getTime(), notes: [],
      items: [{ slot: 1, pillarId: "herramientas-ia", kind: "original", hookPattern: "list", format: "talking_head", angle: "tutorial", awareness: "problem_aware", videoStyle: "story", audience: "pequeno-negocio", salesAngle: "dolor", scene: "x", mix: "historia", why: "x" }],
    });
    const newer = (await getPlanByDate(db, "2026-11-14"))!.id;
    const id = await saveScript(db, { title: "Con audiencia", bodyMd: "# t", pillar: "herramientas-ia", createdAt: NOW.getTime() });
    await attachScriptToPlan(db, id, newer, 1);
    await start();
    const { body } = await get(`/guiones/${id}`);
    expect(body).toContain("Historia de cliente · Historia · para quien ya siente el problema · Dueños de negocios pequeños · ángulo: dolor");
  });
});

describe("the CTA goal is shown", () => {
  it("script detail and the plan table say what the closing asks for", async () => {
    await savePlan(db, {
      date: "2026-11-14", seed: "t", createdAt: NOW.getTime(), notes: [],
      items: [{ slot: 1, pillarId: "herramientas-ia", kind: "original", hookPattern: "list", format: "talking_head", angle: "tutorial", mix: "tip", growthCta: "send", why: "x" }],
    });
    const newer = (await getPlanByDate(db, "2026-11-14"))!.id;
    const id = await saveScript(db, { title: "Con meta", bodyMd: "# t", pillar: "herramientas-ia", createdAt: NOW.getTime() });
    await attachScriptToPlan(db, id, newer, 1);
    await start();
    expect((await get(`/guiones/${id}`)).body).toContain("Meta: que lo envíen");
    // an older plan item without growthCta parses and shows no goal
    const old = await slotScript(1, "Sin meta", "herramientas-ia");
    expect((await get(`/guiones/${old}`)).body).not.toContain("Meta:");
  });

  it("Hoy: the plan table has a Meta column", async () => {
    await db.execute({ sql: "DELETE FROM plans WHERE date = '2026-11-15'", args: [] });
    await savePlan(db, {
      date: "2026-11-15", seed: "s", createdAt: NOW.getTime(), notes: [],
      items: [{ slot: 1, pillarId: "herramientas-ia", kind: "original", hookPattern: "list", format: "talking_head", angle: "tutorial", mix: "remix", growthCta: "follow", why: "x" }],
    });
    await start();
    const { body } = await get("/");
    expect(body).toContain("<th");
    expect(body).toContain("Meta: seguidores");
  });
});

describe("the content type is shown", () => {
  it("Hoy: the plan table and the script card say the content type", async () => {
    await db.execute({ sql: "DELETE FROM plans WHERE date = '2026-11-15'", args: [] });
    await savePlan(db, {
      date: "2026-11-15", seed: "s", createdAt: NOW.getTime(), notes: [],
      items: [{ slot: 1, pillarId: "herramientas-ia", kind: "original", hookPattern: "list", format: "talking_head", angle: "tutorial", mix: "historia", contentType: "caso_exito", why: "x" }],
    });
    const today = (await getPlanByDate(db, "2026-11-15"))!.id;
    const id = await saveScript(db, { title: "Guion con tipo", bodyMd: "# t", pillar: "herramientas-ia", createdAt: NOW.getTime() });
    await attachScriptToPlan(db, id, today, 1);
    await start();
    const { body } = await get("/");
    expect(body).toContain("Caso de éxito");
    expect(body).toContain("Tipo: Caso de éxito");
  });
});

describe("GET / (Hoy)", () => {
  it("puts today's scripts above the plan with title, pillar, status and Aprobar/Rechazar for drafts", async () => {
    const draft = await slotScript(1, "Guion borrador de hoy", "herramientas-ia");
    const approved = await slotScript(2, "Guion aprobado de hoy", "negocio-ia");
    await setScriptStatus(db, approved, "approved");
    await start();
    const res = await get("/");
    expect(res.status).toBe(200);
    expect(res.body).toContain("Guion borrador de hoy");
    expect(res.body).toContain("Guion aprobado de hoy");
    expect(res.body).toContain("Borrador");
    expect(res.body).toContain("Aprobado");
    expect(res.body.indexOf("Guion borrador de hoy")).toBeLessThan(res.body.indexOf("Plan del día"));
    expect(res.body).toContain(`action="/guiones/${draft}/estado"`);
    expect(res.body).toContain("Aprobar");
    expect(res.body).toContain("Rechazar");
    expect(res.body).not.toContain(`action="/guiones/${approved}/estado"`);
    expect(res.body).toContain(`href="/grabar/${approved}"`);
  });

  it("approving from Hoy returns to Hoy", async () => {
    const draft = await slotScript(1, "Guion borrador de hoy", "herramientas-ia");
    await start();
    const body = new URLSearchParams({ estado: "approved", volver: "hoy", _csrf: await csrf() }).toString();
    const res = await request("POST", `/guiones/${draft}/estado`, {
      body,
      headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), origin: `http://127.0.0.1:${port}` },
    });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/");
    expect((await getScript(db, draft))?.status).toBe("approved");
  });

  it("shows today's carousel with the thumbnail of slide 1 and a link to the detail", async () => {
    const dir = join(root, "out", "2026-11-15-demo");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "slide-01.png"), PNG);
    await writeFile(join(dir, "slide-02.png"), PNG);
    const carouselId = await saveCarousel(db, { title: "Carrusel de hoy", slidesJson: "[]", outDir: dir, planId, createdAt: NOW.getTime() });
    await start();
    const res = await get("/");
    expect(res.body).toContain("Carrusel de hoy");
    expect(res.body).toContain('src="/archivos/2026-11-15-demo/slide-01.png"');
    expect(res.body).not.toContain('src="/archivos/2026-11-15-demo/slide-02.png"');
    expect(res.body).toContain(`href="/carruseles/${carouselId}"`);
    expect(res.body.indexOf("Carrusel de hoy")).toBeLessThan(res.body.indexOf("Plan del día"));
  });

  describe("'mándame esta captura' line", () => {
    const ASK = "Captura del WhatsApp del agente de la pañalera mostrando el mejor precio";
    const LINE = `Para que este carrusel quede mejor, mándame: ${ASK}. Tapa nombres y teléfonos de tus clientes.`;
    const seed = (slidesJson: string) => saveCarousel(db, { title: "Carrusel de hoy", slidesJson, outDir: join(root, "out", "x"), planId, createdAt: NOW.getTime() });

    it("is highlighted on Hoy and on the carousel page when the carousel asks for a capture", async () => {
      const id = await seed(JSON.stringify({ slides: [], captureRequest: ASK }));
      await start();
      const hoy = (await get("/")).body;
      expect(hoy).toContain(LINE);
      expect(hoy).toContain('class="card capture-ask"');
      expect(hoy.indexOf(LINE)).toBeGreaterThan(hoy.indexOf("Carrusel de hoy"));
      expect((await get(`/carruseles/${id}`)).body).toContain(LINE);
    });

    it("escapes the model's text", async () => {
      await seed(JSON.stringify({ slides: [], captureRequest: "<img src=x onerror=alert(1)>" }));
      await start();
      const hoy = (await get("/")).body;
      expect(hoy).not.toContain("<img src=x");
      expect(hoy).toContain("&lt;img src=x");
    });

    it("shows nothing when there is no request, or the stored slides are old or unreadable", async () => {
      const id = await seed("[]");
      await start();
      expect((await get("/")).body).not.toContain("mándame");
      expect((await get(`/carruseles/${id}`)).body).not.toContain("mándame");
    });
  });

  it("says there is no carousel or script yet instead of failing", async () => {
    await start();
    const res = await get("/");
    expect(res.status).toBe(200);
    expect(res.body).toContain("No hay guiones para hoy. Se generan cada mañana a las 7:00.");
    expect(res.body).toContain("No hay carrusel para hoy. Se genera cada mañana a las 7:00.");
  });

  it("escapes script titles", async () => {
    await slotScript(1, "<script>alert(1)</script>", "herramientas-ia");
    await start();
    const res = await get("/");
    expect(res.body).not.toContain("<script>alert");
    expect(res.body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});
