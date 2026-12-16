import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saveCarousel } from "../../src/db/repo.ts";
import { videosDeManifiesto } from "../../src/panel/carrusel-animado.ts";
import { createPanelServer } from "../../src/panel/server.ts";
import { carouselDetailView } from "../../src/panel/views.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";

const NOW = new Date("2026-11-15T15:00:00Z");
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const MP4 = Buffer.alloc(1000, 3);

const entrada = (n: number, over: Record<string, unknown> = {}) => ({
  n,
  diseno: "lista",
  motivoFija: null,
  archivo: `slide-0${n}.mp4`,
  fijo: `slide-0${n}-fijo.png`,
  huella: "h",
  bytes: 1000,
  duracionS: 4,
  error: null,
  medicion: null,
  ...over,
});
const manifiesto = (laminas: unknown[]) => ({ version: 1, estilo: { nombre: "actual", huella: "x" }, sonido: false, laminas, creadoEn: NOW.toISOString() });

let db: Client;
let outRoot: string;
let server: http.Server;
let port: number;
let conId: string;
let sinId: string;

function get(path: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method: "GET", path, headers: { connection: "close", ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}

beforeAll(async () => {
  db = await memDb();
  const brandDir = await tmpBrandDir();
  const base = await mkdtemp(join(tmpdir(), "panel-animado-"));
  outRoot = join(base, "out");
  const con = join(outRoot, "2026-11-15-con");
  const sin = join(outRoot, "2026-11-15-sin");
  await mkdir(join(con, "animado"), { recursive: true });
  await mkdir(sin, { recursive: true });
  for (const d of [con, sin]) {
    await writeFile(join(d, "slide-01.png"), PNG);
    await writeFile(join(d, "slide-02.png"), PNG);
  }
  await writeFile(join(con, "slide-01.mp4"), MP4);
  await writeFile(join(con, "animado", "slide-01.mp4"), MP4);
  await writeFile(join(con, "animado", "slide-02.mp4"), MP4);
  await writeFile(join(con, "animado", "slide-01-fijo.png"), PNG);
  await writeFile(join(con, "animado", "anything.exe"), "x");
  await writeFile(join(base, "secreto.mp4"), MP4);
  await symlink(join(base, "secreto.mp4"), join(con, "animado", "slide-09.mp4"));
  await writeFile(
    join(con, "animado", "animado.json"),
    JSON.stringify(manifiesto([entrada(1), entrada(2, { diseno: "fija", motivoFija: "el título no cabe" }), entrada(3, { archivo: null, fijo: null, error: "No pude armar la lámina 3: boom" })])),
  );
  conId = await saveCarousel(db, { title: "Con animación", slidesJson: "[]", outDir: con, createdAt: NOW.getTime() });
  sinId = await saveCarousel(db, { title: "Sin animación", slidesJson: "[]", outDir: sin, createdAt: NOW.getTime() - 1 });
  server = createPanelServer({ db, brandDir, outRoot, now: () => NOW, timeZone: "America/Bogota" });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
});

describe("videosDeManifiesto", () => {
  it("en orden, con su etiqueta", () => {
    const v = videosDeManifiesto(manifiesto([entrada(2, { diseno: "fija", motivoFija: "no cabe" }), entrada(1), entrada(3, { archivo: null, error: "boom" })]), "/archivos/d/animado/");
    expect(v.map((x) => x.label)).toEqual(["Lámina 1 · animada", "Lámina 2 · imagen fija: no cabe", "Lámina 3 · no se pudo animar: boom"]);
    expect(v[0]!.url).toBe("/archivos/d/animado/slide-01.mp4");
    expect(v[2]!.url).toBeNull();
  });
  it("un manifiesto hostil no da rutas", () => {
    const v = videosDeManifiesto(manifiesto([entrada(1, { archivo: "../../secret.mp4" }), entrada(2, { archivo: "slide-01.mp4/../../x" }), entrada(3, { archivo: "/etc/passwd" }), entrada(4, { archivo: "slide-05.mp4" })]), "/archivos/d/animado/");
    expect(v.every((x) => x.url === null)).toBe(true);
    expect(videosDeManifiesto({ nada: 1 }, "/x/")).toEqual([]);
    expect(videosDeManifiesto(null, "/x/")).toEqual([]);
  });
});

describe("el panel con carruseles animados", () => {
  it("la lista de PNG es la misma con y sin animado/", async () => {
    const con = (await get(`/carruseles/${conId}`)).body.toString();
    const sin = (await get(`/carruseles/${sinId}`)).body.toString();
    const pngs = (h: string) => [...h.matchAll(/<img src="\/archivos\/[^/]+\/([^"]+)"/g)].map((m) => m[1]);
    expect(pngs(con)).toEqual(["slide-01.png", "slide-02.png"]);
    expect(pngs(sin)).toEqual(pngs(con));
  });
  it("la página muestra la sección con las tres etiquetas y la línea de no publicar", async () => {
    const r = await get(`/carruseles/${conId}`);
    const h = r.body.toString();
    expect(h).toContain("Versión animada");
    expect(h).toContain("Lámina 1 · animada");
    expect(h).toContain("Lámina 2 · imagen fija: el título no cabe");
    expect(h).toContain("Lámina 3 · no se pudo animar: No pude armar la lámina 3: boom");
    expect(h).toContain("Estos videos no se publican solos.");
    expect(h).toMatch(/<video controls loop muted playsinline preload="metadata" src="\/archivos\/2026-11-15-con\/animado\/slide-01\.mp4">/);
    expect(h).toContain("Descargar");
    expect(String(r.headers["content-security-policy"])).toContain("media-src 'self'");
  });
  it("sin animado/ no hay sección", async () => {
    const h = (await get(`/carruseles/${sinId}`)).body.toString();
    expect(h).not.toContain("Versión animada");
  });
  it("sirve el MP4 con Range", async () => {
    const r = await get("/archivos/2026-11-15-con/animado/slide-01.mp4");
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toBe("video/mp4");
    expect(r.headers["accept-ranges"]).toBe("bytes");
    const p = await get("/archivos/2026-11-15-con/animado/slide-01.mp4", { range: "bytes=0-99" });
    expect(p.status).toBe(206);
    expect(p.headers["content-range"]).toBe("bytes 0-99/1000");
    expect(p.body.length).toBe(100);
  });
  it("todo lo demás es 404; el PNG sigue andando", async () => {
    for (const path of [
      "/archivos/2026-11-15-con/slide-01.mp4",
      "/archivos/2026-11-15-con/animado/anything.exe",
      "/archivos/2026-11-15-con/animado/..%2f..%2fsecreto.mp4",
      "/archivos/%2e%2e%2fsecreto.mp4",
      "/archivos/2026-11-15-con/animado/slide-09.mp4",
      "/archivos/2026-11-15-con/animado/slide-07.mp4",
    ]) {
      expect((await get(path)).status, path).toBe(404);
    }
    expect((await get("/archivos/2026-11-15-con/slide-01.png")).status).toBe(200);
  });
  it("sin videos, la vista es la misma que antes", () => {
    const row = { id: "c1", scriptId: null, planId: null, title: "T", slidesJson: "[]", outDir: null, status: "draft", createdAt: NOW.getTime() };
    expect(carouselDetailView(row, ["/a.png"], null, [])).toBe(carouselDetailView(row, ["/a.png"], null));
  });
});
