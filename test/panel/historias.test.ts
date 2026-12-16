import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveCarousel } from "../../src/db/repo.ts";
import { createPanelServer } from "../../src/panel/server.ts";
import { STORY_LIMITS } from "../../src/panel/story-upload.ts";
import type { InstagramPublisher } from "../../src/publish/instagram-publish.ts";
import type { ObjectStorage } from "../../src/publish/r2.ts";
import type { PublishingSetup } from "../../src/publish/setup.ts";
import { latestPublication } from "../../src/publish/store.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";

const NOW = new Date("2026-11-20T15:00:00Z");
const BOUNDARY = "----StoryBoundaryZ1";

interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  raw: Buffer;
}

let db: Client;
let server: http.Server;
let port: number;
let root: string;
let tasks: Promise<unknown>[];
let events: string[];
let converted: { src: string; dest: string }[];
let slides: { src: string; dest: string }[];

const jpeg = (extra = 200): Buffer => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(extra, 9)]);
const png = (extra = 200): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(extra, 5)]);
const mp4 = (extra = 200): Buffer => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(extra, 7)]);

function request(method: string, path: string, opts: { headers?: Record<string, string>; body?: Buffer } = {}): Promise<Res> {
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

function post(path: string, fields: Record<string, string>): Promise<Res> {
  const body = Buffer.from(new URLSearchParams(fields).toString());
  return request("POST", path, { body, headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(body.length), origin: `http://127.0.0.1:${port}` } });
}

async function csrf(path: string): Promise<string> {
  const m = /(?:name="_csrf" value="|csrf=)([0-9a-f]{64})/.exec((await get(path)).body);
  if (!m) throw new Error(`no csrf in ${path}`);
  return m[1]!;
}

interface Part {
  name?: string;
  filename?: string;
  data: Buffer;
}
function multipart(parts: Part[]): Buffer {
  const out: Buffer[] = [];
  for (const p of parts) {
    const disp = `form-data; name="${p.name ?? "historia"}"${p.filename === undefined ? "" : `; filename="${p.filename}"`}`;
    out.push(Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: ${disp}\r\nContent-Type: application/octet-stream\r\n\r\n`), p.data, Buffer.from("\r\n"));
  }
  out.push(Buffer.from(`--${BOUNDARY}--\r\n`));
  return Buffer.concat(out);
}
async function upload(parts: Part[], token: string | null): Promise<Res> {
  const body = multipart(parts);
  return request("POST", `/historias/subir${token === null ? "" : `?csrf=${token}`}`, {
    body,
    headers: { "content-type": `multipart/form-data; boundary=${BOUNDARY}`, "content-length": String(body.length), origin: `http://127.0.0.1:${port}` },
  });
}
const goodToken = () => csrf("/historias");
const storiesDir = () => join(root, "out", "historias");
const idOf = (res: Res): string => /\/publicar\/historia\/([^/?]+)/.exec(String(res.headers.location))![1]!;
async function ls(dir: string): Promise<string[]> {
  return (await readdir(dir).catch(() => [])).sort();
}

function makeTools(): Extract<PublishingSetup, { ok: true }> {
  const storage: ObjectStorage = {
    async put(key, _f, type) {
      events.push(`put:${key}:${type}`);
    },
    presignGet: (key) => `https://r2.example/${key}?X-Amz-Signature=zzz`,
    async delete(key) {
      events.push(`delete:${key}`);
    },
  };
  const publisher: InstagramPublisher = {
    async publishReel() {
      throw new Error("not a reel");
    },
    async publishCarousel() {
      throw new Error("not a carousel");
    },
    async publishImage() {
      throw new Error("not an image post");
    },
    async publishStory(input) {
      events.push(`ig:story:${input.imageUrl ? "image" : "video"}`);
      return { mediaId: "S1", permalink: null };
    },
  };
  return { ok: true, tools: { storage, publisher, convertToJpeg: async () => undefined } };
}

async function start(over: { publishing?: PublishingSetup; limits?: { imageBytes: number; videoBytes: number }; probe?: (path: string) => Promise<number | null> } = {}): Promise<void> {
  server = createPanelServer({
    db,
    brandDir: await tmpBrandDir(),
    outRoot: join(root, "out"),
    now: () => NOW,
    timeZone: "America/Bogota",
    takesRoot: join(root, "data", "takes"),
    exportRoot: join(root, "out", "edit"),
    storiesRoot: storiesDir(),
    ...(over.limits && { storyLimits: over.limits }),
    ...(over.probe && { probeVideoSeconds: over.probe }),
    publishing: over.publishing ?? makeTools(),
    convertToJpeg: async (src, dest) => {
      converted.push({ src, dest });
      await writeFile(dest, jpeg(50));
    },
    slideToStory: async (src, dest) => {
      slides.push({ src, dest });
      await writeFile(dest, jpeg(60));
    },
    runBackground: (s) => {
      tasks.push(s());
    },
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
}

beforeEach(async () => {
  db = await memDb();
  root = await mkdtemp(join(tmpdir(), "historias-"));
  await mkdir(join(root, "out"), { recursive: true });
  tasks = [];
  events = [];
  converted = [];
  slides = [];
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  await rm(root, { recursive: true, force: true });
});

describe("nav and /historias", () => {
  it("links 'Historias' in the panel navigation on every screen", async () => {
    await start();
    expect((await get("/")).body).toContain('<a href="/historias">Historias</a>');
  });

  it("shows the upload form with the CSRF token in the action, the limits and an empty list", async () => {
    await start();
    const res = await get("/historias");
    expect(res.status).toBe(200);
    expect(res.body).toMatch(/<form method="post" action="\/historias\/subir\?csrf=[0-9a-f]{64}" enctype="multipart\/form-data">/);
    expect(res.body).toContain('type="file"');
    expect(res.body).toContain("8 MB");
    expect(res.body).toContain("100 MB");
    expect(res.body).toContain("Todavía no has creado historias.");
  });

  it("has the default limits: image 8 MB, video 100 MB", () => {
    expect(STORY_LIMITS).toEqual({ imageBytes: 8 * 1024 * 1024, videoBytes: 100 * 1024 * 1024 });
  });
});

describe("POST /historias/subir", () => {
  it("stores a JPEG as story.jpg under out/historias/<id>/ and redirects to its publish page", async () => {
    await start();
    const res = await upload([{ filename: "foto.JPG", data: jpeg() }], await goodToken());
    expect(res.status).toBe(303);
    const id = idOf(res);
    expect(await ls(join(storiesDir(), id))).toEqual(["story.jpg"]);
    expect(await readFile(join(storiesDir(), id, "story.jpg"))).toEqual(jpeg());
    expect(converted).toHaveLength(0);
  });

  it("converts a PNG to JPEG before anything is stored for publishing, and drops the PNG", async () => {
    await start();
    const res = await upload([{ filename: "arte.png", data: png() }], await goodToken());
    expect(res.status).toBe(303);
    const id = idOf(res);
    expect(await ls(join(storiesDir(), id))).toEqual(["story.jpg"]);
    expect(converted).toHaveLength(1);
    expect(converted[0]!.src.endsWith(".png")).toBe(true);
    expect(converted[0]!.dest).toBe(join(storiesDir(), id, "story.jpg"));
    expect((await readFile(join(storiesDir(), id, "story.jpg"))).length).toBe(jpeg(50).length);
  });

  it("refuses a story video longer than 60 seconds when its duration can be read, and leaves nothing on disk", async () => {
    const probed: string[] = [];
    await start({ probe: async (p) => (probed.push(p), 75.4) });
    const res = await upload([{ filename: "a.mp4", data: mp4() }], await goodToken());
    expect(res.status).toBe(400);
    expect(res.body).toContain("60 segundos");
    expect(probed).toHaveLength(1);
    expect(await ls(storiesDir())).toEqual([]);
  });

  it("accepts the video as today when its duration cannot be read (no ffprobe) or is within 60 seconds", async () => {
    await start({ probe: async () => null });
    expect(await ls(join(storiesDir(), idOf(await upload([{ filename: "a.mp4", data: mp4() }], await goodToken()))))).toEqual(["story.mp4"]);
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await start({ probe: async () => 59.9 });
    expect(await ls(join(storiesDir(), idOf(await upload([{ filename: "b.mov", data: mp4() }], await goodToken()))))).toEqual(["story.mov"]);
  });

  it("accepts mp4 and mov videos with an ftyp box", async () => {
    await start();
    const a = idOf(await upload([{ filename: "a.mp4", data: mp4() }], await goodToken()));
    const b = idOf(await upload([{ filename: "b.MOV", data: mp4() }], await goodToken()));
    expect(await ls(join(storiesDir(), a))).toEqual(["story.mp4"]);
    expect(await ls(join(storiesDir(), b))).toEqual(["story.mov"]);
  });

  it.each([
    ["an extension that is not allowed", { filename: "a.gif", data: jpeg() }],
    ["a .jpg that is not a JPEG", { filename: "a.jpg", data: Buffer.from("MZ not an image at all, an executable") }],
    ["a .png that is really a JPEG", { filename: "a.png", data: jpeg() }],
    ["a .mp4 with no ftyp box", { filename: "a.mp4", data: Buffer.from("this is certainly not a video file") }],
    ["a .mp4 that is an image", { filename: "a.mp4", data: jpeg() }],
    ["an empty file", { filename: "a.jpg", data: Buffer.alloc(0) }],
    ["a tiny file", { filename: "a.jpg", data: Buffer.from("abc") }],
  ] as const)("refuses %s and leaves nothing on disk", async (_n, part) => {
    await start();
    const res = await upload([{ ...part }], await goodToken());
    expect(res.status).toBe(400);
    expect(await ls(storiesDir())).toEqual([]);
    expect(converted).toHaveLength(0);
  });

  it("refuses an image over its limit and a video over its limit (413) and cleans up", async () => {
    await start({ limits: { imageBytes: 1000, videoBytes: 3000 } });
    const t = await goodToken();
    expect((await upload([{ filename: "a.jpg", data: jpeg(2000) }], t)).status).toBe(413);
    expect((await upload([{ filename: "a.png", data: png(2000) }], t)).status).toBe(413);
    expect((await upload([{ filename: "a.mp4", data: mp4(5000) }], t)).status).toBe(413);
    expect(await ls(storiesDir())).toEqual([]);
    // Within its own limit a video may be bigger than the image limit.
    expect((await upload([{ filename: "ok.mp4", data: mp4(1500) }], t)).status).toBe(303);
  });

  it("takes exactly one file", async () => {
    await start();
    const res = await upload([{ filename: "a.jpg", data: jpeg() }, { filename: "b.jpg", data: jpeg() }], await goodToken());
    expect(res.status).toBe(400);
    expect(await ls(storiesDir())).toEqual([]);
  });

  it("refuses without a valid CSRF token or a same-origin request, writing nothing", async () => {
    await start();
    expect((await upload([{ filename: "a.jpg", data: jpeg() }], null)).status).toBe(403);
    expect((await upload([{ filename: "a.jpg", data: jpeg() }], "0".repeat(64))).status).toBe(403);
    const body = multipart([{ filename: "a.jpg", data: jpeg() }]);
    const cross = await request("POST", `/historias/subir?csrf=${await goodToken()}`, { body, headers: { "content-type": `multipart/form-data; boundary=${BOUNDARY}`, "content-length": String(body.length), origin: "http://evil.example" } });
    expect(cross.status).toBe(403);
    expect(await ls(storiesDir())).toEqual([]);
  });

  it("never keeps a .part file", async () => {
    await start();
    const id = idOf(await upload([{ filename: "a.mp4", data: mp4(5000) }], await goodToken()));
    expect((await ls(join(storiesDir(), id))).some((n) => n.endsWith(".part"))).toBe(false);
  });
});

describe("story publish page", () => {
  async function newStory(kind: "jpg" | "mp4" = "jpg"): Promise<string> {
    const part = kind === "jpg" ? { filename: "a.jpg", data: jpeg() } : { filename: "a.mp4", data: mp4() };
    return idOf(await upload([part], await goodToken()));
  }

  it("previews the image with the publish button, the API-limits note and no caption box", async () => {
    await start();
    const id = await newStory();
    const res = await get(`/publicar/historia/${id}`);
    expect(res.status).toBe(200);
    expect(res.body).toContain(`src="/historia-media/${id}"`);
    expect(res.body).toContain("<img");
    expect(res.body).toContain("Publicar historia");
    expect(res.body).toContain("Instagram no deja agregar encuestas, preguntas, links ni música desde aquí. Si quieres eso, publícala desde el celular.");
    expect(res.body).not.toContain("<textarea");
    expect(res.body).toMatch(/name="_csrf" value="[0-9a-f]{64}"/);
  });

  it("previews a video with a video element and the media CSP", async () => {
    await start();
    const id = await newStory("mp4");
    const res = await get(`/publicar/historia/${id}`);
    expect(res.body).toContain("<video");
    expect(res.headers["content-security-policy"]).toContain("media-src 'self'");
  });

  it("serves the media with the right type and Range support, and nothing outside the stories folder", async () => {
    await start();
    const id = await newStory("mp4");
    const full = await get(`/historia-media/${id}`);
    expect(full.headers["content-type"]).toBe("video/mp4");
    expect(full.raw).toEqual(mp4());
    const part = await get(`/historia-media/${id}`, { range: "bytes=0-9" });
    expect(part.status).toBe(206);
    expect(part.raw.length).toBe(10);
    const img = await newStory();
    expect((await get(`/historia-media/${img}`)).headers["content-type"]).toBe("image/jpeg");
    expect((await get("/historia-media/..%2F..%2Fetc")).status).toBe(404);
    expect((await get("/historia-media/nope")).status).toBe(404);
    expect((await get("/publicar/historia/nope")).status).toBe(404);
  });

  it("publishes only after the CSRF-checked tap: image goes out as imageUrl, the object is deleted, the page shows Publicado", async () => {
    await start();
    const id = await newStory();
    expect(events).toEqual([]);
    expect((await post(`/publicar/historia/${id}`, {})).status).toBe(403);
    expect(events).toEqual([]);
    const res = await post(`/publicar/historia/${id}`, { _csrf: await csrf(`/publicar/historia/${id}`) });
    expect(res.status).toBe(303);
    await Promise.all(tasks);
    expect(events[0]).toMatch(/^put:[0-9a-f-]+\.jpg:image\/jpeg$/);
    expect(events).toContain("ig:story:image");
    expect(events.at(-1)).toMatch(/^delete:/);
    expect(await latestPublication(db, "story", id)).toMatchObject({ status: "published", igMediaId: "S1" });
    const page = (await get(`/publicar/historia/${id}`)).body;
    expect(page).toContain("Publicado");
    expect(page).not.toContain("Publicar historia");
  });

  it("a second tap does not publish twice", async () => {
    await start();
    const id = await newStory("mp4");
    const t = await csrf(`/publicar/historia/${id}`);
    await post(`/publicar/historia/${id}`, { _csrf: t });
    await Promise.all(tasks);
    const again = await post(`/publicar/historia/${id}`, { _csrf: t });
    expect(again.status).toBe(303);
    await Promise.all(tasks);
    expect(events.filter((e) => e.startsWith("ig:story"))).toEqual(["ig:story:video"]);
  });

  it("names the missing variables instead of the button when publishing is not configured, and refuses a POST", async () => {
    await start({ publishing: { ok: false, missing: ["IG_USER_ID"] } });
    const id = await newStory();
    const res = await get(`/publicar/historia/${id}`);
    expect(res.body).toContain("IG_USER_ID");
    expect(res.body).not.toContain("Publicar historia");
    expect((await post(`/publicar/historia/${id}`, { _csrf: await goodToken() })).status).toBe(409);
  });

  it("lets the owner confirm an unclear attempt did not publish, like reels and carousels", async () => {
    await start();
    const id = await newStory();
    await db.execute({ sql: "INSERT INTO publications (id, kind, source_id, status, created_at) VALUES ('x','story',?,'unknown',1)", args: [id] });
    const t = await csrf(`/publicar/historia/${id}`);
    expect((await post(`/publicar/historia/${id}/no-se-publico`, { _csrf: t })).status).toBe(303);
    expect((await latestPublication(db, "story", id))?.status).toBe("failed");
  });

  it("lists recent stories with their status on /historias", async () => {
    await start();
    const a = await newStory();
    const b = await newStory("mp4");
    await post(`/publicar/historia/${a}`, { _csrf: await csrf(`/publicar/historia/${a}`) });
    await Promise.all(tasks);
    const body = (await get("/historias")).body;
    expect(body).toContain(`/publicar/historia/${a}`);
    expect(body).toContain(`/publicar/historia/${b}`);
    expect(body).toContain("Publicada");
    expect(body).toContain("Sin publicar");
    expect(body).not.toContain("Todavía no has creado historias.");
  });
});

describe("story from a carousel slide", () => {
  async function seedCarousel(n = 3): Promise<string> {
    const dir = join(root, "out", "carousels", "c1");
    await mkdir(dir, { recursive: true });
    for (let i = 1; i <= n; i++) await writeFile(join(dir, `slide-${String(i).padStart(2, "0")}.png`), "png");
    return saveCarousel(db, { title: "Mi carrusel", slidesJson: JSON.stringify({ caption: "x", slides: [] }), outDir: dir, createdAt: NOW.getTime() });
  }

  it("the carousel publish page offers 'Usar una diapositiva como historia' as a CSRF-protected form", async () => {
    await start();
    const id = await seedCarousel();
    const body = (await get(`/publicar/carrusel/${id}`)).body;
    expect(body).toContain("Usar una diapositiva como historia");
    expect(body).toMatch(new RegExp(`<form method="post" action="/historias/desde-carrusel/${id}">`));
  });

  it("converts slide 1 with the injected converter (right source and destination) and lands on the story page", async () => {
    await start();
    const id = await seedCarousel();
    const res = await post(`/historias/desde-carrusel/${id}`, { _csrf: await csrf(`/publicar/carrusel/${id}`) });
    expect(res.status).toBe(303);
    const sid = idOf(res);
    expect(slides).toEqual([{ src: join(root, "out", "carousels", "c1", "slide-01.png"), dest: join(storiesDir(), sid, "story.jpg") }]);
    expect(await ls(join(storiesDir(), sid))).toEqual(["story.jpg"]);
    expect((await get(`/publicar/historia/${sid}`)).status).toBe(200);
    expect(events).toEqual([]); // nothing is published by creating it
  });

  it("refuses without CSRF, without slides or for an unknown carousel, and cleans up when the conversion fails", async () => {
    await start();
    const id = await seedCarousel();
    expect((await post(`/historias/desde-carrusel/${id}`, {})).status).toBe(403);
    const empty = await saveCarousel(db, { title: "Sin imágenes", slidesJson: "{}", outDir: join(root, "out", "carousels", "vacio"), createdAt: NOW.getTime() });
    const t = await csrf(`/publicar/carrusel/${id}`);
    expect((await post(`/historias/desde-carrusel/${empty}`, { _csrf: t })).status).toBe(409);
    expect((await post("/historias/desde-carrusel/nope", { _csrf: t })).status).toBe(404);
    expect(await ls(storiesDir())).toEqual([]);
    expect((await stat(join(root, "out"))).isDirectory()).toBe(true);
  });

  it("a failing conversion is a 422 with a message and leaves no folder behind", async () => {
    server = undefined as never;
    await start();
    await new Promise<void>((r) => server.close(() => r()));
    server = createPanelServer({
      db,
      brandDir: await tmpBrandDir(),
      outRoot: join(root, "out"),
      now: () => NOW,
      timeZone: "America/Bogota",
      storiesRoot: storiesDir(),
      slideToStory: async () => {
        throw new Error("No se encontró `ffmpeg`: instálalo.");
      },
      convertToJpeg: async () => {
        throw new Error("No se pudo convertir una diapositiva a JPEG.");
      },
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
    const id = await seedCarousel();
    const slide = await post(`/historias/desde-carrusel/${id}`, { _csrf: await goodToken() });
    expect(slide.status).toBe(422);
    expect(slide.body).toContain("ffmpeg");
    const png422 = await upload([{ filename: "a.png", data: png() }], await goodToken());
    expect(png422.status).toBe(422);
    expect(await ls(storiesDir())).toEqual([]);
  });
});

describe("probeVideoSeconds", () => {
  it("returns null (never throws) when ffprobe is missing or cannot read the file", async () => {
    const { probeVideoSeconds } = await import("../../src/panel/story-upload.ts");
    expect(await probeVideoSeconds("/nonexistent/video.mp4", { bin: "/nonexistent/ffprobe" })).toBeNull();
  });
});
