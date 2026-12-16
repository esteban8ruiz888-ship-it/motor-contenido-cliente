import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getScript, saveCarousel, saveScript, setScriptStatus } from "../../src/db/repo.ts";
import { latestPublication } from "../../src/publish/store.ts";
import { PublishError, type InstagramPublisher } from "../../src/publish/instagram-publish.ts";
import type { ObjectStorage } from "../../src/publish/r2.ts";
import type { PublishingSetup } from "../../src/publish/setup.ts";
import { createPanelServer } from "../../src/panel/server.ts";
import { renderScriptMd } from "../../src/scripting/schema.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";
import { validScript } from "../scripting/helpers.ts";

const NOW = new Date("2026-11-19T15:00:00Z");
const SECRET = "EAAB-super-secret-token";

interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

let db: Client;
let server: http.Server;
let port: number;
let root: string;
let tasks: Promise<unknown>[];
let events: string[];
let gate: { promise: Promise<void>; open: () => void } | null;
let failWith: Error | null;
let brandConfig: object | null = null;

const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(1000, 7)]);

function request(method: string, path: string, opts: { headers?: Record<string, string>; body?: string } = {}): Promise<Res & { raw: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers: { connection: "close", ...opts.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: raw.toString("utf8"), raw });
      });
    });
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}
const get = (path: string, headers: Record<string, string> = {}) => request("GET", path, { headers });

async function csrf(path: string): Promise<string> {
  const page = await get(path);
  const m = /name="_csrf" value="([0-9a-f]+)"/.exec(page.body);
  if (!m) throw new Error(`no csrf in ${path} (${page.status})`);
  return m[1]!;
}

function post(path: string, fields: Record<string, string>, headers: Record<string, string> = {}) {
  const body = new URLSearchParams(fields).toString();
  return request("POST", path, {
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), origin: `http://127.0.0.1:${port}`, ...headers },
  });
}

async function settle(): Promise<void> {
  await Promise.all(tasks);
}

function makeTools(): Extract<PublishingSetup, { ok: true }> {
  const storage: ObjectStorage = {
    async put(key) {
      events.push(`put:${key}`);
    },
    presignGet: (key) => `https://r2.example/${key}?X-Amz-Signature=zzz`,
    async delete(key) {
      events.push(`delete:${key}`);
    },
  };
  const publisher: InstagramPublisher = {
    async publishReel() {
      events.push("ig:reel");
      if (gate) await gate.promise;
      if (failWith) throw failWith;
      return { mediaId: "M1", permalink: "https://www.instagram.com/reel/abc/" };
    },
    async publishCarousel({ imageUrls }) {
      events.push(`ig:carousel:${imageUrls.length}`);
      return { mediaId: "M2", permalink: "https://www.instagram.com/p/xyz/" };
    },
    async publishImage() {
      events.push("ig:image");
      return { mediaId: "M5", permalink: "https://www.instagram.com/p/one/" };
    },
    async publishStory() {
      throw new Error("not used here");
    },
  };
  return {
    ok: true,
    tools: {
      storage,
      publisher,
      convertToJpeg: async (src, dest) => {
        events.push(`jpeg:${src.split("/").pop()}`);
        await writeFile(dest, "jpeg");
      },
    },
  };
}

async function start(setup: PublishingSetup | "none" = makeTools()): Promise<void> {
  const publishing = setup === "none" ? undefined : setup;
  const brandDir = await tmpBrandDir();
  if (brandConfig) await writeFile(join(brandDir, "carrusel.json"), JSON.stringify(brandConfig));
  server = createPanelServer({
    db,
    brandDir,
    outRoot: join(root, "out"),
    now: () => NOW,
    timeZone: "America/Bogota",
    takesRoot: join(root, "data", "takes"),
    exportRoot: join(root, "out", "edit"),
    publishing,
    runBackground: (start) => {
      tasks.push(start());
    },
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
}

async function filmedScript(): Promise<string> {
  const s = validScript();
  const id = await saveScript(db, { title: s.title, bodyMd: renderScriptMd(s), pillar: s.pillar, createdAt: NOW.getTime() });
  await setScriptStatus(db, id, "approved");
  await setScriptStatus(db, id, "filmed");
  return id;
}

async function putFinal(id: string): Promise<void> {
  await mkdir(join(root, "out", "edit", id), { recursive: true });
  await writeFile(join(root, "out", "edit", id, "FINAL.mp4"), mp4);
}

const jpegBytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 9)]);
async function putCover(id: string, bytes: Buffer = jpegBytes): Promise<void> {
  await mkdir(join(root, "out", "edit", id), { recursive: true });
  await writeFile(join(root, "out", "edit", id, "PORTADA.jpg"), bytes);
}

beforeEach(async () => {
  db = await memDb();
  root = await mkdtemp(join(tmpdir(), "publicar-"));
  await mkdir(join(root, "out"), { recursive: true });
  tasks = [];
  events = [];
  gate = null;
  failWith = null;
  brandConfig = null;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  await rm(root, { recursive: true, force: true });
});

describe("reel confirmation page", () => {
  it("shows the video, the account, the prefilled caption and the publish button", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    const res = await get(`/publicar/reel/${id}`);
    expect(res.status).toBe(200);
    expect(res.body).toContain(`<video`);
    expect(res.body).toContain(`src="/final/${id}"`);
    expect(res.body).toContain("<textarea");
    expect(res.body).toContain(validScript().hook);
    expect(res.body).toContain(validScript().cta);
    expect(res.body).toContain("Publicar en Instagram");
    expect(res.body).toMatch(/name="_csrf" value="[0-9a-f]{64}"/);
    expect(res.body).toContain("@");
    expect(res.headers["content-security-policy"]).toContain("media-src 'self'");
  });

  it("explains where FINAL.mp4 goes when there is no final video, without a publish button", async () => {
    await start();
    const id = await filmedScript();
    const res = await get(`/publicar/reel/${id}`);
    expect(res.status).toBe(200);
    expect(res.body).toContain("FINAL.mp4");
    expect(res.body).toContain(`out/edit/${id}/FINAL.mp4`);
    expect(res.body).not.toContain("Publicar en Instagram");
  });

  it("names the missing variables instead of the button, and never crashes", async () => {
    await start({ ok: false, missing: ["R2_BUCKET", "IG_USER_ID"] });
    const id = await filmedScript();
    await putFinal(id);
    const res = await get(`/publicar/reel/${id}`);
    expect(res.status).toBe(200);
    expect(res.body).toContain("R2_BUCKET");
    expect(res.body).toContain("IG_USER_ID");
    expect(res.body).not.toContain("Publicar en Instagram");
  });

  it("treats a panel started without publishing setup as not configured", async () => {
    await start("none");
    const id = await filmedScript();
    await putFinal(id);
    const res = await get(`/publicar/reel/${id}`);
    expect(res.status).toBe(200);
    expect(res.body).not.toContain("Publicar en Instagram");
  });

  it("404s for unknown scripts and 409s for a draft", async () => {
    await start();
    expect((await get("/publicar/reel/nope")).status).toBe(404);
    const s = validScript();
    const draft = await saveScript(db, { title: s.title, bodyMd: renderScriptMd(s), createdAt: NOW.getTime() });
    expect((await get(`/publicar/reel/${draft}`)).status).toBe(409);
  });

  it("links to the publish page from the script detail and from Grabar once a final video exists", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    expect((await get(`/guiones/${id}`)).body).toContain(`/publicar/reel/${id}`);
    expect((await get(`/grabar/${id}`)).body).toContain(`/publicar/reel/${id}`);
  });

  it("Grabar tells where to leave the final video when there is none", async () => {
    await start();
    const id = await filmedScript();
    const body = (await get(`/grabar/${id}`)).body;
    expect(body).toContain("FINAL.mp4");
    expect(body).not.toContain(`href="/publicar/reel/${id}"`);
  });
});

describe("final video route", () => {
  it("serves exactly that file with range support", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    const full = await get(`/final/${id}`);
    expect(full.status).toBe(200);
    expect(full.headers["content-type"]).toBe("video/mp4");
    expect(full.headers["accept-ranges"]).toBe("bytes");
    expect(full.raw.equals(mp4)).toBe(true);
    const part = await get(`/final/${id}`, { range: "bytes=0-9" });
    expect(part.status).toBe(206);
    expect(part.headers["content-range"]).toBe(`bytes 0-9/${mp4.length}`);
    expect(part.raw.equals(mp4.subarray(0, 10))).toBe(true);
    expect((await get(`/final/${id}`, { range: "bytes=9999-" })).status).toBe(416);
  });

  it("404s without a file and for ids that try to escape", async () => {
    await start();
    expect((await get("/final/nope")).status).toBe(404);
    expect((await get("/final/..%2F..%2Fetc")).status).toBe(404);
    expect((await get("/final/a/b")).status).toBe(404);
  });
});

describe("reel cover", () => {
  it("shows the cover, the save link and the upload sentence when PORTADA.jpg exists", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    await putCover(id);
    const body = (await get(`/publicar/reel/${id}`)).body;
    expect(body).toContain("Portada");
    expect(body).toContain(`src="/portada/${id}"`);
    expect(body).toContain(`href="/portada/${id}" download="portada.jpg"`);
    expect(body).toContain("Guardar portada");
    expect(body).toContain("Esta portada se sube junto con el video.");
    expect(body).not.toContain("todavía no tiene portada");
  });

  it("warns when there is no cover but still allows publishing", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    const body = (await get(`/publicar/reel/${id}`)).body;
    expect(body).toContain("Este video todavía no tiene portada. Instagram elegirá un cuadro al azar. Pídele la portada a Claude antes de publicar.");
    expect(body).not.toContain("/portada/");
    expect(body).toContain("Publicar en Instagram");
  });

  it("keeps the cover and the save link after publishing, without the upload sentence", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    await putCover(id);
    const token = await csrf(`/publicar/reel/${id}`);
    await post(`/publicar/reel/${id}`, { _csrf: token, caption: "Hola #ia" });
    await settle();
    const body = (await get(`/publicar/reel/${id}`)).body;
    expect(body).toContain("Publicado");
    expect(body).toContain(`src="/portada/${id}"`);
    expect(body).toContain("Guardar portada");
    expect(body).not.toContain("Esta portada se sube junto con el video.");
  });

  it("uploads the cover with the video when publishing", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    await putCover(id);
    const token = await csrf(`/publicar/reel/${id}`);
    await post(`/publicar/reel/${id}`, { _csrf: token, caption: "Hola #ia" });
    await settle();
    expect(events.filter((e) => e.startsWith("put:"))).toHaveLength(2);
    expect(events.filter((e) => e.startsWith("delete:"))).toHaveLength(2);
  });

  it("refuses to publish with an invalid cover before uploading anything", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    await putCover(id, Buffer.from("not a jpeg at all"));
    const page = (await get(`/publicar/reel/${id}`)).body;
    expect(page).toContain("JPEG");
    const token = await csrf(`/publicar/reel/${id}`);
    const res = await post(`/publicar/reel/${id}`, { _csrf: token, caption: "Hola #ia" });
    expect(res.status).toBe(422);
    expect(res.body).toContain("JPEG");
    await settle();
    expect(events).toEqual([]);
    expect(await latestPublication(db, "reel", id)).toBeNull();
  });
});

describe("cover route", () => {
  it("serves exactly that file as image/jpeg", async () => {
    await start();
    const id = await filmedScript();
    await putCover(id);
    const res = await get(`/portada/${id}`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("image/jpeg");
    expect(res.raw.equals(jpegBytes)).toBe(true);
  });

  it("404s without a file, for an invalid file and for ids that try to escape", async () => {
    await start();
    const id = await filmedScript();
    expect((await get(`/portada/${id}`)).status).toBe(404);
    await putCover(id, Buffer.from("nope"));
    expect((await get(`/portada/${id}`)).status).toBe(404);
    expect((await get("/portada/..%2F..%2Fetc")).status).toBe(404);
    expect((await get("/portada/a/b")).status).toBe(404);
  });
});

describe("POST publish (reel)", () => {
  it("requires the CSRF token and a same-origin request", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    expect((await post(`/publicar/reel/${id}`, { caption: "x" })).status).toBe(403);
    expect((await post(`/publicar/reel/${id}`, { caption: "x", _csrf: "bad" })).status).toBe(403);
    const t = await csrf(`/publicar/reel/${id}`);
    expect((await post(`/publicar/reel/${id}`, { caption: "x", _csrf: t }, { origin: "http://evil.example" })).status).toBe(403);
    await settle();
    expect(events).toEqual([]);
  });

  it("publishes in the background after a valid POST, then shows Publicado with the link and cleans up", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    const t = await csrf(`/publicar/reel/${id}`);
    const res = await post(`/publicar/reel/${id}`, { caption: "Mi texto #ia", _csrf: t });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(`/publicar/reel/${id}`);
    await settle();
    expect(events.filter((e) => e === "ig:reel")).toHaveLength(1);
    expect(events.filter((e) => e.startsWith("delete:"))).toHaveLength(1);
    const page = await get(`/publicar/reel/${id}`);
    expect(page.body).toContain("Publicado");
    expect(page.body).toContain("https://www.instagram.com/reel/abc/");
    expect(page.body).not.toContain("Publicar en Instagram");
    expect((await getScript(db, id))?.status).toBe("published");
  });

  it("shows progress while Instagram is processing and refuses a second tap", async () => {
    let open!: () => void;
    gate = { promise: new Promise<void>((r) => (open = r)), open: () => open() };
    await start();
    const id = await filmedScript();
    await putFinal(id);
    const t = await csrf(`/publicar/reel/${id}`);
    await post(`/publicar/reel/${id}`, { caption: "x", _csrf: t });
    const page = await get(`/publicar/reel/${id}`);
    expect(page.body).toContain("Publicando");
    expect(page.body).toContain("Instagram está procesando el video");
    expect(page.body).not.toContain("Publicar en Instagram");
    const nonce = /<script nonce="([^"]+)"/.exec(page.body)?.[1];
    expect(nonce).toBeTruthy();
    expect(page.headers["content-security-policy"]).toContain(`'nonce-${nonce}'`);
    const second = await post(`/publicar/reel/${id}`, { caption: "x", _csrf: t });
    expect(second.status).toBe(303);
    gate.open();
    await settle();
    expect(events.filter((e) => e === "ig:reel")).toHaveLength(1);
  });

  it("shows the plain error and a Reintentar button after a failure, and a retry works", async () => {
    failWith = new PublishError("processing_error", "Instagram no pudo procesar el video (ERROR).");
    await start();
    const id = await filmedScript();
    await putFinal(id);
    const t = await csrf(`/publicar/reel/${id}`);
    await post(`/publicar/reel/${id}`, { caption: "x", _csrf: t });
    await settle();
    const page = await get(`/publicar/reel/${id}`);
    expect(page.body).toContain("Instagram no pudo procesar el video");
    expect(page.body).toContain("Reintentar");
    expect(page.body).not.toContain("X-Amz-Signature");
    expect(events.filter((e) => e.startsWith("delete:"))).toHaveLength(1);
    failWith = null;
    tasks = [];
    await post(`/publicar/reel/${id}`, { caption: "x", _csrf: t });
    await settle();
    expect((await get(`/publicar/reel/${id}`)).body).toContain("Publicado");
  });

  it("rejects an invalid caption with the page re-rendered and nothing uploaded", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    const t = await csrf(`/publicar/reel/${id}`);
    const long = "á".repeat(2201);
    const res = await post(`/publicar/reel/${id}`, { caption: long, _csrf: t });
    expect(res.status).toBe(422);
    expect(res.body).toContain("2200");
    expect(res.body).toContain(long.slice(0, 50));
    await settle();
    expect(events).toEqual([]);
  });

  it("accepts a caption that is long in url-encoded bytes (accents and emoji)", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    const t = await csrf(`/publicar/reel/${id}`);
    const res = await post(`/publicar/reel/${id}`, { caption: "ñ😀".repeat(1000), _csrf: t });
    expect(res.status).toBe(303);
    await settle();
  });

  it("does nothing when publishing is not configured", async () => {
    await start({ ok: false, missing: ["R2_BUCKET"] });
    const id = await filmedScript();
    await putFinal(id);
    const t = await csrf(`/guiones/${id}`).catch(() => "");
    const res = await post(`/publicar/reel/${id}`, { caption: "x", _csrf: t });
    expect([403, 409]).toContain(res.status);
    await settle();
    expect(events).toEqual([]);
  });

  it("never renders the Instagram token", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    const bodies = [(await get(`/publicar/reel/${id}`)).body, (await get(`/guiones/${id}`)).body];
    for (const b of bodies) expect(b).not.toContain(SECRET);
  });
});

const CAPTION_CONFIG = { hashtags: { "herramientas-ia": ["#herramientasia", "#ia"], default: ["#general"] }, offerByPillar: { "herramientas-ia": "curso-ia" } };
const FULL_SLIDES = [
  { kind: "cover", heading: "Una pañalera recibe *15 proveedores*", body: "Así lo resolví.", teaser: "t" },
  { kind: "problem", heading: "Revisar a mano te come el día", teaser: "t" },
  { kind: "solution", heading: "El agente lo hace", visual: { type: "cards", title: "A", cards: [{ label: "Lee", detail: "propuestas" }, { label: "Compara" }] }, teaser: "t" },
  { kind: "proof", heading: "Resultado", body: "Minutos en vez de horas.", teaser: "t" },
  { kind: "cta", heading: "¿Qué tarea te come el día?" },
];

describe("full captions prefilled", () => {
  it("carousel: builds hook, cards, keyword line and pillar hashtags from the slides and its plan", async () => {
    brandConfig = CAPTION_CONFIG;
    await start();
    const dir = join(root, "out", "carousels", "c2");
    await mkdir(dir, { recursive: true });
    for (const n of ["01", "02"]) await writeFile(join(dir, `slide-${n}.png`), "png");
    const planId = "plan-1";
    await db.execute({ sql: "INSERT INTO plans (id, date, seed, items_json, created_at) VALUES (?, ?, ?, ?, ?)", args: [planId, "2026-11-19", "s", JSON.stringify({ items: [{ slot: 1, pillarId: "herramientas-ia", kind: "original", hookPattern: "x", format: "x", angle: "x", why: "x" }], notes: [] }), NOW.getTime()] });
    const id = await saveCarousel(db, { title: "Mi carrusel", slidesJson: JSON.stringify(FULL_SLIDES), outDir: dir, planId, createdAt: NOW.getTime() });
    const body = (await get(`/publicar/carrusel/${id}`)).body;
    const area = /<textarea[^>]*>([\s\S]*?)<\/textarea>/.exec(body)![1]!;
    expect(area).toContain("Una pañalera recibe 15 proveedores. Así lo resolví.");
    expect(area).toContain("✅ Lee: propuestas");
    expect(area).toContain("Comenta CURSO y te escribo.");
    expect(area).toContain("#herramientasia #ia");
    expect(area).not.toContain("*");
  });

  it("carousel without a plan: uses the pillar and keyword stored with the slides", async () => {
    brandConfig = CAPTION_CONFIG;
    await start();
    const dir = join(root, "out", "carousels", "c3");
    await mkdir(dir, { recursive: true });
    for (const n of ["01", "02"]) await writeFile(join(dir, `slide-${n}.png`), "png");
    const slidesJson = JSON.stringify({ slides: FULL_SLIDES, pillar: "herramientas-ia", keyword: "AGENTE" });
    const id = await saveCarousel(db, { title: "Mi carrusel", slidesJson, outDir: dir, createdAt: NOW.getTime() });
    const area = /<textarea[^>]*>([\s\S]*?)<\/textarea>/.exec((await get(`/publicar/carrusel/${id}`)).body)![1]!;
    expect(area).toContain("Comenta AGENTE y te escribo.");
    expect(area).toContain("#herramientasia #ia");
  });

  it("reel: adds the steps, the pillar hashtags and no duplicate keyword line", async () => {
    brandConfig = CAPTION_CONFIG;
    await start();
    const id = await filmedScript();
    await putFinal(id);
    const area = /<textarea[^>]*>([\s\S]*?)<\/textarea>/.exec((await get(`/publicar/reel/${id}`)).body)![1]!;
    expect(area).toContain(validScript().hook);
    expect(area).toContain(validScript().sections.solucion);
    expect(area).toContain(validScript().cta);
    expect(area).toContain("#herramientasia #ia");
    expect(area).not.toContain("y te escribo");
  });
});

describe("carousel", () => {
  async function seedCarousel(n = 3): Promise<string> {
    const dir = join(root, "out", "carousels", "c1");
    await mkdir(dir, { recursive: true });
    for (let i = 1; i <= n; i++) await writeFile(join(dir, `slide-${String(i).padStart(2, "0")}.png`), "png");
    return saveCarousel(db, { title: "Mi carrusel", slidesJson: JSON.stringify({ caption: "Texto del carrusel #ia", slides: [] }), outDir: dir, createdAt: NOW.getTime() });
  }

  it("shows slide thumbnails, the caption from the carousel and the publish button", async () => {
    await start();
    const id = await seedCarousel();
    const res = await get(`/publicar/carrusel/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.match(/<img /g)).toHaveLength(3);
    expect(res.body).toContain("Texto del carrusel #ia");
    expect(res.body).toContain("Publicar en Instagram");
    expect((await get(`/carruseles/${id}`)).body).toContain(`/publicar/carrusel/${id}`);
  });

  it("publishes the slides in order after a CSRF-protected POST", async () => {
    await start();
    const id = await seedCarousel(3);
    expect((await post(`/publicar/carrusel/${id}`, { caption: "x" })).status).toBe(403);
    const t = await csrf(`/publicar/carrusel/${id}`);
    expect((await post(`/publicar/carrusel/${id}`, { caption: "Cap", _csrf: t })).status).toBe(303);
    await settle();
    expect(events.filter((e) => e.startsWith("jpeg:"))).toEqual(["jpeg:slide-01.png", "jpeg:slide-02.png", "jpeg:slide-03.png"]);
    expect(events).toContain("ig:carousel:3");
    expect(events.filter((e) => e.startsWith("delete:"))).toHaveLength(3);
    expect((await get(`/publicar/carrusel/${id}`)).body).toContain("Publicado");
  });

  it("publishes a one-slide post (an infografía) as a single image, and says so on the page", async () => {
    await start();
    const id = await seedCarousel(1);
    const page = await get(`/publicar/carrusel/${id}`);
    expect(page.body).toContain("Publicar en Instagram");
    expect(page.body).toMatch(/una sola imagen/i);
    const t = await csrf(`/publicar/carrusel/${id}`);
    expect((await post(`/publicar/carrusel/${id}`, { caption: "Cap", _csrf: t })).status).toBe(303);
    await settle();
    expect(events).toContain("ig:image");
    expect(events.some((e) => e.startsWith("ig:carousel"))).toBe(false);
    expect((await get(`/publicar/carrusel/${id}`)).body).toContain("Publicado");
  });

  it("explains that more than 20 slides do not fit and offers no button", async () => {
    await start();
    const id = await seedCarousel(21);
    const res = await get(`/publicar/carrusel/${id}`);
    expect(res.body).toMatch(/entre 1 y 20/);
    expect(res.body).not.toContain("Publicar en Instagram");
  });
});

describe("unknown outcome", () => {
  async function publishedUnknown(): Promise<{ id: string; t: string }> {
    failWith = new PublishError("unknown_outcome", "No se pudo confirmar si Instagram publicó. Revisa tu Instagram antes de reintentar.");
    await start();
    const id = await filmedScript();
    await putFinal(id);
    const t = await csrf(`/publicar/reel/${id}`);
    await post(`/publicar/reel/${id}`, { caption: "x", _csrf: t });
    await settle();
    return { id, t };
  }

  it("asks the owner to check Instagram and offers no Reintentar and no publish form", async () => {
    const { id } = await publishedUnknown();
    const page = await get(`/publicar/reel/${id}`);
    expect(page.status).toBe(200);
    expect(page.body).toContain("Revisa tu Instagram antes de reintentar");
    expect(page.body).not.toContain(">Reintentar<");
    expect(page.body).not.toContain('id="caption"');
    expect(page.body).not.toContain("Publicar en Instagram");
    expect(page.body).toContain("No se publicó, reintentar");
    expect((await latestPublication(db, "reel", id))?.status).toBe("unknown");
  });

  it("refuses to publish again while unknown (no second post)", async () => {
    const { id, t } = await publishedUnknown();
    failWith = null;
    tasks = [];
    const res = await post(`/publicar/reel/${id}`, { caption: "x", _csrf: t });
    expect(res.status).toBe(303);
    await settle();
    expect(events.filter((e) => e === "ig:reel")).toHaveLength(1);
  });

  it("moves unknown to failed only through a CSRF POST, then the normal retry works", async () => {
    const { id, t } = await publishedUnknown();
    expect((await post(`/publicar/reel/${id}/no-se-publico`, {})).status).toBe(403);
    expect((await post(`/publicar/reel/${id}/no-se-publico`, { _csrf: t }, { origin: "http://evil.example" })).status).toBe(403);
    expect((await latestPublication(db, "reel", id))?.status).toBe("unknown");
    const ok = await post(`/publicar/reel/${id}/no-se-publico`, { _csrf: t });
    expect(ok.status).toBe(303);
    expect(ok.headers.location).toBe(`/publicar/reel/${id}`);
    const page = await get(`/publicar/reel/${id}`);
    expect(page.body).toContain("Reintentar");
    failWith = null;
    tasks = [];
    await post(`/publicar/reel/${id}`, { caption: "x", _csrf: t });
    await settle();
    expect((await get(`/publicar/reel/${id}`)).body).toContain("Publicado");
  });

  it("refuses the confirmation when the attempt is not unknown", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    const t = await csrf(`/publicar/reel/${id}`);
    await post(`/publicar/reel/${id}`, { caption: "x", _csrf: t });
    await settle();
    expect((await post(`/publicar/reel/${id}/no-se-publico`, { _csrf: t })).status).toBe(409);
    expect((await latestPublication(db, "reel", id))?.status).toBe("published");
  });
});

describe("no attempt is left stuck in publishing", () => {
  it("a POST without a final video claims nothing", async () => {
    await start();
    const id = await filmedScript();
    const t = await csrf(`/guiones/${id}`).catch(() => "");
    const res = await post(`/publicar/reel/${id}`, { caption: "x", _csrf: t });
    expect([403, 409]).toContain(res.status);
    expect(await latestPublication(db, "reel", id)).toBeNull();
  });

  it("a failure between the claim and the start of the background task marks the attempt failed", async () => {
    await start();
    const id = await filmedScript();
    await putFinal(id);
    const t = await csrf(`/publicar/reel/${id}`);
    await new Promise<void>((r) => server.close(() => r()));
    server = createPanelServer({
      db,
      brandDir: await tmpBrandDir(),
      outRoot: join(root, "out"),
      now: () => NOW,
      timeZone: "America/Bogota",
      exportRoot: join(root, "out", "edit"),
      publishing: makeTools(),
      runBackground: () => {
        throw new Error("cannot schedule");
      },
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
    const t2 = await csrf(`/publicar/reel/${id}`);
    const res = await post(`/publicar/reel/${id}`, { caption: "x", _csrf: t2 });
    expect(res.status).toBe(500);
    expect(t).not.toBe("");
    expect((await latestPublication(db, "reel", id))?.status).toBe("failed");
  });
});
