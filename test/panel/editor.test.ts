import { existsSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { latestPublication } from "../../src/publish/store.ts";
import { cargarEstiloBase, estiloUsadoDe, pasadasAfectadas, writeEstiloUsado } from "../../src/edit/estilos.ts";
import { DEFAULT_ESTILO, parseEstilo } from "../../src/edit/style.ts";
import { readNotas } from "../../src/edit/notas.ts";
import { construirLineaDeTiempo } from "../../src/panel/editor.ts";
import { approve, markGenerated, markValidated, newState, readState, writeState } from "../../src/edit/state.ts";
import { ANIMACIONES_UI, LETRAS_UI, PALETAS_UI, TRANSICIONES_UI } from "../../src/panel/editor.ts";
import { siguienteAccion, type Siguiente } from "../../src/panel/editor-run.ts";
import { createPanelServer, type PanelOptions } from "../../src/panel/server.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";

const NOW = new Date("2026-12-13T15:00:00Z");
const BOUNDARY = "----EditorTestBoundary";

interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

let db: Client;
let server: http.Server;
let port: number;
let root: string;
let exportRoot: string;
let pending: Promise<unknown>[];

function request(method: string, path: string, opts: { headers?: Record<string, string>; body?: Buffer } = {}): Promise<Res> {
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

const get = (path: string, headers: Record<string, string> = {}) => request("GET", path, { headers });

function post(path: string, fields: Record<string, string>, headers: Record<string, string> = {}): Promise<Res> {
  const body = Buffer.from(new URLSearchParams(fields).toString());
  return request("POST", path, {
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(body.length), origin: `http://127.0.0.1:${port}`, ...headers },
  });
}

async function token(): Promise<string> {
  const page = await get("/editor");
  const m = /name="_csrf" value="([0-9a-f]+)"/.exec(page.body);
  if (!m) throw new Error(`no csrf token (status ${page.status})`);
  return m[1]!;
}

const mp4 = (fill = 1): Buffer => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(64, fill)]);

function upload(id: string, files: { filename: string; data: Buffer }[], csrf: string | null): Promise<Res> {
  const parts: Buffer[] = [];
  for (const f of files) {
    parts.push(Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="tomas"; filename="${f.filename}"\r\nContent-Type: video/mp4\r\n\r\n`), f.data, Buffer.from("\r\n"));
  }
  parts.push(Buffer.from(`--${BOUNDARY}--\r\n`));
  const body = Buffer.concat(parts);
  return request("POST", `/editor/${id}/tomas${csrf === null ? "" : `?csrf=${csrf}`}`, {
    body,
    headers: { "content-type": `multipart/form-data; boundary=${BOUNDARY}`, "content-length": String(body.length), origin: `http://127.0.0.1:${port}` },
  });
}

async function start(opts: Partial<PanelOptions> = {}): Promise<void> {
  pending = [];
  server = createPanelServer({
    db,
    brandDir: await tmpBrandDir(),
    outRoot: join(root, "out"),
    now: () => NOW,
    timeZone: "America/Bogota",
    exportRoot,
    runBackground: (fn) => {
      pending.push(fn().catch(() => undefined));
    },
    ...opts,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
}

/** A state with the first `hasta` passes approved (5 = the whole edit is done). */
async function aprobarPasadas(dir: string, hasta: number): Promise<void> {
  let s = newState({ scriptId: "casa", toma: { archivo: "x.mp4", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true }, now: NOW });
  for (let n = 1; n <= hasta; n += 1) {
    s = markGenerated(s, n, { now: NOW, archivos: [], huellaPlan: "h" });
    s = markValidated(s, n, { now: NOW, archivos: [], huellaPlan: "h", avisos: [] });
    s = approve(s, n, { now: NOW, huellaPlan: "h" });
  }
  await writeState(dir, s);
}

/** A state with the first `hasta` passes drawn and validated but not yet approved by the person. */
async function generarPasadas(dir: string, hasta: number): Promise<void> {
  let s = newState({ scriptId: "casa", toma: { archivo: "x.mp4", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true }, now: NOW });
  for (let n = 1; n <= hasta; n += 1) {
    s = markGenerated(s, n, { now: NOW, archivos: [], huellaPlan: "h" });
    s = markValidated(s, n, { now: NOW, archivos: [], huellaPlan: "h", avisos: [] });
    if (n < hasta) s = approve(s, n, { now: NOW, huellaPlan: "h" });
  }
  await writeState(dir, s);
}

async function proyecto(id: string, extra: { takes?: boolean; final?: boolean; pasadas?: number } = {}): Promise<string> {
  const dir = join(exportRoot, id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "proyecto.json"), JSON.stringify({ nombre: id, creado: NOW.toISOString() }));
  if (extra.takes) {
    await mkdir(join(dir, "tomas"), { recursive: true });
    await writeFile(join(dir, "tomas", "toma-1-aaaa.mp4"), mp4());
    await writeFile(join(dir, "manifest.json"), JSON.stringify({ takes: [{ path: join(dir, "tomas", "toma-1-aaaa.mp4"), sizeBytes: 72 }] }));
  }
  if (extra.final) await writeFile(join(dir, "FINAL.mp4"), mp4(7));
  if (extra.pasadas !== undefined) await aprobarPasadas(dir, extra.pasadas);
  return dir;
}

beforeEach(async () => {
  db = await memDb();
  root = await mkdtemp(join(tmpdir(), "editor-"));
  exportRoot = join(root, "out", "edit");
  await mkdir(exportRoot, { recursive: true });
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe("lista de proyectos", () => {
  it("muestra los proyectos y la barra lateral tiene Editor de video", async () => {
    await start();
    await proyecto("la-pradera");
    const res = await get("/editor");
    expect(res.status).toBe(200);
    expect(res.body).toContain("/editor/la-pradera");
    expect(res.body).toContain("Editor de video");
    expect(res.body).toContain('name="nombre"');
    expect((await get("/")).body).toContain('href="/editor"');
  });

  it("crea un proyecto con un nombre y lo lleva a subir tomas", async () => {
    await start();
    const csrf = await token();
    const res = await post("/editor/nuevo", { _csrf: csrf, nombre: "Casa Pradera Ñandú" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa-pradera-nandu");
    expect((await stat(join(exportRoot, "casa-pradera-nandu"))).isDirectory()).toBe(true);
  });

  it("rechaza un nombre vacío y un token malo", async () => {
    await start();
    const csrf = await token();
    expect((await post("/editor/nuevo", { _csrf: csrf, nombre: "  !!  " })).status).toBe(422);
    expect((await post("/editor/nuevo", { _csrf: "x".repeat(64), nombre: "casa" })).status).toBe(403);
  });
});

describe("archivar proyectos", () => {
  it("archivar mueve la carpeta a _archivo, lo saca de la lista y de los selectores", async () => {
    await start();
    await proyecto("prueba-corte-2");
    await proyecto("la-pradera");
    const csrf = await token();
    const res = await post("/editor/prueba-corte-2/archivar", { _csrf: csrf });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor");
    expect((await stat(join(exportRoot, "_archivo", "prueba-corte-2"))).isDirectory()).toBe(true);
    await expect(stat(join(exportRoot, "prueba-corte-2"))).rejects.toThrow();
    const lista = await get("/editor");
    expect(lista.body).not.toContain('href="/editor/prueba-corte-2"');
    expect(lista.body).toContain('href="/editor/la-pradera"');
    expect(lista.body).toContain("Ver archivados");
    expect((await get("/editor/prueba-corte-2")).status).toBe(404);
  });

  it("los archivados no salen para «Usar este estilo en un video»", async () => {
    await start();
    await proyecto("vieja");
    await proyecto("viva");
    const csrf = await token();
    await post("/editor/vieja/archivar", { _csrf: csrf });
    const rf = await get("/editor/referencias");
    expect(rf.body).not.toContain("/editor/vieja/estilo");
  });

  it("«Ver archivados» los lista y Restaurar los devuelve a la lista", async () => {
    await start();
    await proyecto("vieja");
    const csrf = await token();
    await post("/editor/vieja/archivar", { _csrf: csrf });
    const arch = await get("/editor/_archivados");
    expect(arch.status).toBe(200);
    expect(arch.body).toContain("vieja");
    expect(arch.body).toContain("/editor/_archivados/vieja/restaurar");
    const res = await post("/editor/_archivados/vieja/restaurar", { _csrf: csrf });
    expect(res.status).toBe(303);
    expect((await stat(join(exportRoot, "vieja"))).isDirectory()).toBe(true);
    expect((await get("/editor")).body).toContain('href="/editor/vieja"');
  });

  it("no archiva un video que se está editando, ni con token malo, ni un nombre raro", async () => {
    await start();
    await proyecto("casa");
    const csrf = await token();
    expect((await post("/editor/casa/archivar", { _csrf: "x".repeat(64) })).status).toBe(403);
    expect((await post("/editor/_archivados/..%2Fcasa/restaurar", { _csrf: csrf })).status).toBe(404);
    expect((await post("/editor/_archivo/archivar", { _csrf: csrf })).status).toBe(404);
  });

  it("si ya hay uno archivado con ese nombre no lo pisa", async () => {
    await start();
    await proyecto("casa");
    const csrf = await token();
    await post("/editor/casa/archivar", { _csrf: csrf });
    await proyecto("casa");
    expect((await post("/editor/casa/archivar", { _csrf: csrf })).status).toBe(303);
    expect((await readdir(join(exportRoot, "_archivo"))).length).toBe(2);
  });

  it("restaurar no pisa un video vivo con el mismo nombre", async () => {
    await start();
    await proyecto("casa");
    const csrf = await token();
    await post("/editor/casa/archivar", { _csrf: csrf });
    await proyecto("casa");
    const res = await post("/editor/_archivados/casa/restaurar", { _csrf: csrf });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa-restaurado");
    expect((await stat(join(exportRoot, "casa-restaurado"))).isDirectory()).toBe(true);
    expect((await stat(join(exportRoot, "casa"))).isDirectory()).toBe(true);
  });

  it("si «-restaurado» también existe, sigue con -restaurado-2", async () => {
    await start();
    await proyecto("casa");
    const csrf = await token();
    await post("/editor/casa/archivar", { _csrf: csrf });
    await proyecto("casa");
    await post("/editor/_archivados/casa/restaurar", { _csrf: csrf });
    await post("/editor/casa/archivar", { _csrf: csrf });
    await proyecto("casa");
    const res = await post("/editor/_archivados/casa/restaurar", { _csrf: csrf });
    expect(res.headers.location).toBe("/editor/casa-restaurado-2");
  });

  it("al restaurar con otro nombre, las tomas del manifiesto apuntan a la carpeta nueva y no a otro video", async () => {
    await start();
    await proyecto("casa", { takes: true });
    const csrf = await token();
    await post("/editor/casa/archivar", { _csrf: csrf });
    await proyecto("casa", { takes: true });
    await post("/editor/_archivados/casa/restaurar", { _csrf: csrf });
    const manifest = JSON.parse(await readFile(join(exportRoot, "casa-restaurado", "manifest.json"), "utf8")) as { takes: { path: string }[] };
    expect(manifest.takes).toHaveLength(1);
    for (const t of manifest.takes) expect(t.path).toBe(join(exportRoot, "casa-restaurado", "tomas", "toma-1-aaaa.mp4"));
  });

  it("al restaurar con otro nombre, los demás archivos con rutas absolutas (estado, apoyo, tomas) dejan de apuntar al video viejo", async () => {
    await start();
    const dirVieja = await proyecto("casa", { takes: true });
    const toma = join(dirVieja, "tomas", "toma-1-aaaa.mp4");
    await writeFile(join(dirVieja, "estado.json"), JSON.stringify({ toma: { archivo: toma, duracionS: 3 }, otro: "texto normal" }));
    await writeFile(join(dirVieja, "apoyo-estado.json"), JSON.stringify({ tomas: [{ archivo: toma }] }));
    await writeFile(join(dirVieja, "tomas.json"), JSON.stringify([{ archivo: join(dirVieja, "tomas", "toma-1-aaaa.mp4"), inicio: 0 }]));
    const csrf = await token();
    await post("/editor/casa/archivar", { _csrf: csrf });
    await proyecto("casa", { takes: true });
    await post("/editor/_archivados/casa/restaurar", { _csrf: csrf });
    const nueva = join(exportRoot, "casa-restaurado");
    const propia = join(nueva, "tomas", "toma-1-aaaa.mp4");
    for (const f of ["estado.json", "apoyo-estado.json", "tomas.json"]) {
      const texto = await readFile(join(nueva, f), "utf8");
      expect(texto, f).toContain(propia);
      expect(texto, f).not.toContain(join(exportRoot, "casa", "tomas"));
      expect(texto, f).not.toContain(join(exportRoot, "_archivo"));
    }
    expect(JSON.parse(await readFile(join(nueva, "estado.json"), "utf8")).otro).toBe("texto normal");
  });

  it("dos restauraciones a la vez del mismo video: una gana y la otra recibe un aviso, nunca un error ni una carpeta pisada", async () => {
    await start();
    await proyecto("casa", { takes: true });
    const csrf = await token();
    await post("/editor/casa/archivar", { _csrf: csrf });
    const [a, b] = await Promise.all([post("/editor/_archivados/casa/restaurar", { _csrf: csrf }), post("/editor/_archivados/casa/restaurar", { _csrf: csrf })]);
    expect([a.status, b.status].sort()).toEqual([303, 404]);
    expect((await readdir(exportRoot)).filter((n) => n.startsWith("casa"))).toHaveLength(1);
  });

  it("no deja crear un video con un nombre que choca con una pantalla del editor", async () => {
    await start();
    const csrf = await token();
    for (const nombre of ["Referencias", "nuevo", "Archivados"]) {
      const res = await post("/editor/nuevo", { _csrf: csrf, nombre });
      expect(res.status, nombre).toBe(422);
      expect(res.body).toContain("otro nombre");
    }
    await expect(stat(join(exportRoot, "referencias"))).rejects.toThrow();
  });
});

describe("subir tomas", () => {
  it("guarda las tomas dentro del proyecto y las anota en manifest.json con su ruta completa", async () => {
    await start();
    await proyecto("casa");
    const csrf = await token();
    const res = await upload("casa", [{ filename: "MVI_1.MP4", data: mp4() }, { filename: "MVI_2.mov", data: mp4(2) }], csrf);
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa");
    const manifest = JSON.parse(await readFile(join(exportRoot, "casa", "manifest.json"), "utf8")) as { takes: { path: string }[] };
    expect(manifest.takes).toHaveLength(2);
    for (const t of manifest.takes) expect(t.path.startsWith(join(exportRoot, "casa", "tomas"))).toBe(true);
    const page = await get("/editor/casa");
    expect(page.body).toContain("2 tomas");
    expect(page.body).toContain("/editor/casa/toma/");
    expect(page.body).toContain("Siguiente");
  });

  describe("tipo de cada toma: Hablando / Casa", () => {
    const manifestDe = async () => (JSON.parse(await readFile(join(exportRoot, "casa", "manifest.json"), "utf8")) as { takes: { path: string; tipo?: string }[] }).takes;
    async function conDosTomas(): Promise<{ csrf: string; a: string; b: string }> {
      await start();
      await proyecto("casa");
      const csrf = await token();
      await upload("casa", [{ filename: "MVI_1.MP4", data: mp4() }, { filename: "MVI_2.mov", data: mp4(2) }], csrf);
      const [a, b] = (await manifestDe()).map((t) => basename(t.path));
      return { csrf, a: a!, b: b! };
    }
    const select = (body: string, name: string) => new RegExp(`<select[^>]*name="tipo:${name}"[^>]*>([\\s\\S]*?)</select>`).exec(body)?.[1] ?? "";

    it("cada toma muestra «Hablando» y «Casa» sin nada elegido cuando no se sabe", async () => {
      const { a } = await conDosTomas();
      const page = await get("/editor/casa");
      const sel = select(page.body, a);
      expect(sel).toContain("Hablando");
      expect(sel).toContain("Casa");
      expect(sel).toMatch(/<option value="" selected>/);
      expect(sel).not.toMatch(/<option value="(hablando|apoyo)" selected>/);
    });

    it("trae elegido lo que el editor detectó (tipos-tomas.json): una toma de apoyo sale como «Casa»", async () => {
      const { a, b } = await conDosTomas();
      const dir = join(exportRoot, "casa");
      await writeFile(join(dir, "tipos-tomas.json"), JSON.stringify([{ archivo: join(dir, "tomas", a), tipo: "hablando", palabrasPorSegundo: 2, forzado: false }, { archivo: join(dir, "tomas", b), tipo: "apoyo", palabrasPorSegundo: 0, forzado: false }]));
      const page = await get("/editor/casa");
      expect(select(page.body, a)).toMatch(/<option value="hablando" selected>/);
      expect(select(page.body, b)).toMatch(/<option value="apoyo" selected>/);
    });

    it("guardar escribe `tipo` en manifest.json (forzando al clasificador) y deja lo demás como estaba", async () => {
      const { csrf, a, b } = await conDosTomas();
      const antes = await manifestDe();
      const res = await post("/editor/casa/tipos", { _csrf: csrf, [`tipo:${a}`]: "hablando", [`tipo:${b}`]: "apoyo" });
      expect(res.status).toBe(303);
      expect(res.headers.location).toBe("/editor/casa?guardado=1");
      const despues = await manifestDe();
      expect(despues.map((t) => [basename(t.path), t.tipo])).toEqual([[a, "hablando"], [b, "apoyo"]]);
      expect(despues.map((t) => t.path)).toEqual(antes.map((t) => t.path));
      expect(select((await get("/editor/casa")).body, b)).toMatch(/<option value="apoyo" selected>/);
    });

    it("«sin elegir» quita el tipo forzado de esa toma", async () => {
      const { csrf, a, b } = await conDosTomas();
      await post("/editor/casa/tipos", { _csrf: csrf, [`tipo:${a}`]: "apoyo", [`tipo:${b}`]: "apoyo" });
      await post("/editor/casa/tipos", { _csrf: csrf, [`tipo:${a}`]: "", [`tipo:${b}`]: "apoyo" });
      expect((await manifestDe()).map((t) => t.tipo)).toEqual([undefined, "apoyo"]);
    });

    it("rechaza un tipo que no existe o una toma que no es del proyecto, sin escribir nada", async () => {
      const { csrf, a } = await conDosTomas();
      const antes = await readFile(join(exportRoot, "casa", "manifest.json"), "utf8");
      expect((await post("/editor/casa/tipos", { _csrf: csrf, [`tipo:${a}`]: "fondo" })).status).toBe(422);
      expect((await post("/editor/casa/tipos", { _csrf: csrf, "tipo:../../x.mp4": "apoyo" })).status).toBe(422);
      expect(await readFile(join(exportRoot, "casa", "manifest.json"), "utf8")).toBe(antes);
    });

    it("tras guardar se ve «Guardado ✓»; sin guardar no", async () => {
      const { csrf, a } = await conDosTomas();
      expect((await get("/editor/casa")).body).not.toContain("Guardado ✓");
      await post("/editor/casa/tipos", { _csrf: csrf, [`tipo:${a}`]: "hablando" });
      expect((await get("/editor/casa?guardado=1")).body).toContain("Guardado ✓");
    });

    it("«¿Grabaste con la cámara de lado?»: cada toma lo pregunta con vista previa y lo elegido queda marcado", async () => {
      const { csrf, a, b } = await conDosTomas();
      const body = (await get("/editor/casa")).body;
      expect(body).toContain("¿Grabaste con la cámara de lado?");
      expect(body).toContain(`name="lado:${a}"`);
      await post("/editor/casa/tipos", { _csrf: csrf, [`lado:${a}`]: "si", [`lado:${b}`]: "no" });
      const t = (JSON.parse(await readFile(join(exportRoot, "casa", "manifest.json"), "utf8")) as { takes: { path: string; camaraDeLado?: string }[] }).takes;
      expect(t.map((x) => x.camaraDeLado)).toEqual(["si", "no"]);
      const page = (await get("/editor/casa")).body;
      expect(new RegExp(`name="lado:${a}"[^>]*>[\\s\\S]*?<option value="si" selected>`).test(page)).toBe(true);
      expect(page).toContain("ed-lado-si");
    });

    it("avisa antes de editar que un reel dura hasta 90 s cuando las tomas suman más (el aviso va oculto y lo muestra la suma de duraciones)", async () => {
      await conDosTomas();
      const body = (await get("/editor/casa")).body;
      expect(body).toMatch(/data-largo[^>]*hidden/);
      expect(body).toContain("dura hasta 90 segundos");
      expect(body).toContain("if(t>90)");
    });

    it("«Encajar completo»: la toma horizontal se ofrece con esa opción, se guarda como «encajar» y vuelve marcada", async () => {
      const { csrf, a } = await conDosTomas();
      const body = (await get("/editor/casa")).body;
      expect(body).toContain("Encajar completo");
      expect(body).toContain("No, recortar al centro");
      await post("/editor/casa/tipos", { _csrf: csrf, [`lado:${a}`]: "encajar" });
      expect((await manifestDe()).map((x: any) => x.camaraDeLado)).toEqual(["encajar", undefined]);
      const page = (await get("/editor/casa")).body;
      expect(new RegExp(`name="lado:${a}"[^>]*>[\\s\\S]*?<option value="encajar" selected>`).test(page)).toBe(true);
    });

    it("«no sé» (vacío) quita la respuesta; un valor raro se rechaza", async () => {
      const { csrf, a } = await conDosTomas();
      await post("/editor/casa/tipos", { _csrf: csrf, [`lado:${a}`]: "si" });
      await post("/editor/casa/tipos", { _csrf: csrf, [`lado:${a}`]: "" });
      expect((await manifestDe()).map((x: any) => x.camaraDeLado)).toEqual([undefined, undefined]);
      expect((await post("/editor/casa/tipos", { _csrf: csrf, [`lado:${a}`]: "quizás" })).status).toBe(422);
    });

    it("cambiar la respuesta sobre un video ya editado obliga a rehacer desde el principio", async () => {
      const { csrf, a } = await conDosTomas();
      await aprobarPasadas(join(exportRoot, "casa"), 1);
      await post("/editor/casa/tipos", { _csrf: csrf, [`lado:${a}`]: "si" });
      expect((await stat(join(exportRoot, "casa", "rehacer.json"))).isFile()).toBe(true);
    });

    it("marcar una toma como «Casa» (o «Hablando») en un video ya editado, o con la edición a medias tras un fallo, obliga a rehacer desde los cortes", async () => {
      const { csrf, a, b } = await conDosTomas();
      const dir = join(exportRoot, "casa");
      await writeFile(join(dir, "tipos-tomas.json"), JSON.stringify([{ archivo: join(dir, "tomas", a), tipo: "hablando", palabrasPorSegundo: 2, forzado: false }, { archivo: join(dir, "tomas", b), tipo: "hablando", palabrasPorSegundo: 2, forzado: false }]));
      await aprobarPasadas(dir, 1);
      // Saving the form as it came (every take with what the editor detected) changes nothing: no mark, nothing to redo.
      await post("/editor/casa/tipos", { _csrf: csrf, [`tipo:${a}`]: "hablando", [`tipo:${b}`]: "hablando" });
      expect((await manifestDe()).map((t) => t.tipo)).toEqual([undefined, undefined]);
      await expect(stat(join(dir, "rehacer.json"))).rejects.toThrow();
      // The owner says the second one is the house: another voice track, so the cuts start over.
      await post("/editor/casa/tipos", { _csrf: csrf, [`tipo:${a}`]: "hablando", [`tipo:${b}`]: "apoyo" });
      expect((await manifestDe()).map((t) => t.tipo)).toEqual([undefined, "apoyo"]);
      expect(JSON.parse(await readFile(join(dir, "rehacer.json"), "utf8")).motivo).toContain("«Hablando»");
      // Saving the same marks again is not a change.
      await rm(join(dir, "rehacer.json"));
      await post("/editor/casa/tipos", { _csrf: csrf, [`tipo:${a}`]: "hablando", [`tipo:${b}`]: "apoyo" });
      await expect(stat(join(dir, "rehacer.json"))).rejects.toThrow();
      // Taking the mark back is a change again.
      await post("/editor/casa/tipos", { _csrf: csrf, [`tipo:${a}`]: "hablando", [`tipo:${b}`]: "" });
      expect((await stat(join(dir, "rehacer.json"))).isFile()).toBe(true);
    });

    it("una toma que el editor no supo clasificar con seguridad dice «Revisa esta toma» con el motivo; al marcarla, el aviso se va", async () => {
      const { csrf, a, b } = await conDosTomas();
      const dir = join(exportRoot, "casa");
      const motivo = "En esta toma se oye gente hablando, pero mucho más bajo que la voz principal: la tomé como imágenes de la casa con una conversación de fondo.";
      await writeFile(join(dir, "tipos-tomas.json"), JSON.stringify([
        { archivo: join(dir, "tomas", a), tipo: "hablando", palabrasPorSegundo: 2, forzado: false },
        { archivo: join(dir, "tomas", b), tipo: "apoyo", palabrasPorSegundo: 2.8, forzado: false, dudosa: true, motivo },
      ]));
      const page = (await get("/editor/casa")).body;
      expect(page.match(/Revisa esta toma\./g)).toHaveLength(1);
      expect(page).toContain("conversación de fondo");
      expect(page).toContain("1 toma que no supe clasificar con seguridad");
      expect(select(page, b)).toMatch(/<option value="apoyo" selected>/);
      // Confirming a doubtful take as what the editor guessed IS a decision: it is written down and the notice goes away.
      await post("/editor/casa/tipos", { _csrf: csrf, [`tipo:${a}`]: "hablando", [`tipo:${b}`]: "apoyo" });
      expect((await manifestDe()).map((t) => t.tipo)).toEqual([undefined, "apoyo"]);
      const despues = (await get("/editor/casa")).body;
      expect(despues).not.toContain("Revisa esta toma.");
      expect(despues).not.toContain("no supe clasificar");
    });

    it("sin dudas no aparece ningún aviso de revisar", async () => {
      await conDosTomas();
      expect((await get("/editor/casa")).body).not.toContain("Revisa esta toma");
    });

    it("sin token no guarda", async () => {
      const { a } = await conDosTomas();
      expect((await post("/editor/casa/tipos", { [`tipo:${a}`]: "apoyo" })).status).toBe(403);
    });
  });

  it("rechaza lo que no es video y no guarda nada", async () => {
    await start();
    await proyecto("casa");
    const csrf = await token();
    const res = await upload("casa", [{ filename: "nota.txt", data: Buffer.from("hola") }], csrf);
    expect(res.status).toBe(400);
    expect((await get("/editor/casa")).body).toContain("Todavía no has subido");
  });

  it("pide el token", async () => {
    await start();
    await proyecto("casa");
    expect((await upload("casa", [{ filename: "a.mp4", data: mp4() }], null)).status).toBe(403);
  });
});

describe("rutas seguras", () => {
  it("no deja salir de la carpeta con ids ni nombres de toma raros", async () => {
    await start();
    await proyecto("casa", { takes: true, final: true });
    for (const p of ["/editor/..", "/editor/%2e%2e/estilo", "/editor/..%2f..%2fetc/revisar", "/editor/a%2fb", "/editor/casa/toma/..%2fmanifest.json", "/editor/casa/toma/nada.mp4", "/editor/nada/video", "/editor/casa/otra"]) {
      expect((await get(p)).status, p).toBe(404);
    }
    const csrf = await token();
    expect((await upload("..", [{ filename: "a.mp4", data: mp4() }], csrf)).status).toBe(404);
    expect((await post("/editor/..%2f/aprobar", { _csrf: csrf })).status).toBe(404);
  });

  it("sirve la toma y el video final con Range", async () => {
    await start();
    await proyecto("casa", { takes: true, final: true });
    const toma = await get("/editor/casa/toma/toma-1-aaaa.mp4");
    expect(toma.status).toBe(200);
    expect(toma.headers["accept-ranges"]).toBe("bytes");
    const parcial = await get("/editor/casa/video", { range: "bytes=0-9" });
    expect(parcial.status).toBe(206);
    expect(parcial.headers["content-range"]).toMatch(/^bytes 0-9\//);
  });
});

describe("botones Hablando / Casa", () => {
  it("caben dentro de la tarjeta de la toma (no se cortan)", async () => {
    await start();
    await proyecto("casa", { takes: true });
    const body = (await get("/editor/casa")).body;
    expect(body).toMatch(/\.ed-pills \.ed-pill \{[^}]*min-width: 0/);
    expect(body).toMatch(/\.ed-pills \.ed-pill \{[^}]*white-space: nowrap/);
  });
});

describe("vista previa de los cambios entre tomas", () => {
  it("cada tarjeta lleva dos cuadros y su propia animación, con tomas del proyecto como cuadros", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true });
    await writeFile(join(dir, "tomas", "toma-2-bbbb.mp4"), mp4(3));
    await writeFile(join(dir, "manifest.json"), JSON.stringify({ takes: ["toma-1-aaaa.mp4", "toma-2-bbbb.mp4"].map((n) => ({ path: join(dir, "tomas", n), sizeBytes: 72 })) }));
    const body = (await get("/editor/casa/estilo")).body;
    for (const t of ["barrido", "corte", "zoom", "fundido"]) {
      const m = new RegExp(`tr-pv tr-${t}">(.*?)</div>`, "s").exec(body);
      expect(m, t).not.toBeNull();
      expect(m![1]).toContain("tr-a");
      expect(m![1]).toContain("tr-b");
      expect(m![1]).toContain("/editor/casa/toma/toma-1-aaaa.mp4");
      expect(m![1]).toContain("/editor/casa/toma/toma-2-bbbb.mp4");
    }
    for (const k of ["tr1", "tr2", "tr3", "tr4"]) expect(body).toContain(`@keyframes ${k}`);
  });

  it("sin tomas usa dos paneles de color", async () => {
    await start();
    await proyecto("casa");
    const body = (await get("/editor/casa/estilo")).body;
    expect(/tr-pv tr-barrido">(.*?)<\/div>/s.exec(body)![1]).not.toContain("<video");
  });
});

describe("estilo", () => {
  it("muestra las animaciones, transiciones, colores y letras con sus nombres", async () => {
    await start();
    await proyecto("casa");
    const res = await get("/editor/casa/estilo");
    expect(res.status).toBe(200);
    for (const a of ANIMACIONES_UI) expect(res.body).toContain(a.nombre);
    for (const t of TRANSICIONES_UI) expect(res.body).toContain(t.nombre);
    for (const p of PALETAS_UI) expect(res.body).toContain(p.nombre);
    for (const l of LETRAS_UI) expect(res.body).toContain(l.nombre);
    expect(res.body).toContain("@keyframes");
    expect(ANIMACIONES_UI).toHaveLength(6);
  });

  it("guarda la elección en el estilo del proyecto y sigue siendo un estilo válido", async () => {
    await start();
    await proyecto("casa");
    const csrf = await token();
    const res = await post("/editor/casa/estilo", { _csrf: csrf, animacion: "golpe-rebote", transicion: "zoom", paleta: "dorado", letra: "fuerte" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa/proceso");
    const guardado = JSON.parse(await readFile(join(exportRoot, "casa", "estilo-proyecto.json"), "utf8")) as { graficos: { animacionTexto: string }; transiciones: { tipo: string } };
    expect(guardado.graficos.animacionTexto).toBe("golpe-rebote");
    expect(guardado.transiciones.tipo).toBe("zoom");
    const estilo = parseEstilo(guardado);
    expect(estilo.subtitulos.acento?.color).toBe(PALETAS_UI.find((p) => p.id === "dorado")!.principal);
    expect(estilo.subtitulos.tipografia.letras).toBe("mayusculas");
    const otra = await get("/editor/casa/estilo");
    expect(otra.body).toMatch(/value="golpe-rebote"[^>]*checked/);
    expect(otra.body).toMatch(/value="zoom"[^>]*checked/);
  });

  it("ofrece «Inmobiliaria (como La Pradera)» con un clic, sin exigir el resto del formulario", async () => {
    await start();
    await proyecto("casa");
    const res = await get("/editor/casa/estilo");
    expect(res.body).toContain("Inmobiliaria (como La Pradera)");
    expect(res.body).toMatch(/<button[^>]*name="preset"[^>]*value="inmobiliaria-claro"[^>]*formnovalidate|<button[^>]*formnovalidate[^>]*name="preset"[^>]*value="inmobiliaria-claro"/);
  });

  it("al elegir el estilo de fábrica se guarda ese estilo para el video y se sigue al proceso", async () => {
    await start();
    await proyecto("casa");
    const csrf = await token();
    const res = await post("/editor/casa/estilo", { _csrf: csrf, preset: "inmobiliaria-claro" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa/proceso");
    const guardado = parseEstilo(JSON.parse(await readFile(join(exportRoot, "casa", "estilo-proyecto.json"), "utf8")));
    const fabrica = await cargarEstiloBase("inmobiliaria-claro");
    expect(guardado).toEqual(fabrica);
    expect(guardado.graficos.acento.principal).toBe("#F2F56A");
    const nombres = (await readdir(join(exportRoot, "casa"))).filter((f) => /^estilo-proyecto-[0-9a-f]{8}\.json$/.test(f));
    expect(nombres).toHaveLength(1);
  });

  it("un estilo de fábrica que no existe se rechaza y no escribe nada", async () => {
    await start();
    await proyecto("casa");
    const csrf = await token();
    for (const malo of ["../estilo-video", "nada", ""]) {
      const res = await post("/editor/casa/estilo", { _csrf: csrf, preset: malo, animacion: "suave-abajo", transicion: "barrido", paleta: "dorado", letra: "redonda" });
      expect(res.status, malo).toBe(malo === "" ? 303 : 422);
    }
  });

  it("rechaza un estilo que no existe y no escribe nada", async () => {
    await start();
    await proyecto("casa");
    const csrf = await token();
    for (const malo of [{ animacion: "explosion" }, { transicion: "cubo" }, { paleta: "fucsia" }, { letra: "../../etc/passwd" }]) {
      const res = await post("/editor/casa/estilo", { _csrf: csrf, animacion: "suave-abajo", transicion: "barrido", paleta: "dorado", letra: "redonda", ...malo });
      expect(res.status, JSON.stringify(malo)).toBe(422);
    }
    await expect(stat(join(exportRoot, "casa", "estilo-proyecto.json"))).rejects.toThrow();
  });
});

describe("editar", () => {
  const pasos = (acciones: Siguiente[]) => {
    const cola = [...acciones];
    let n = 0;
    return async () => {
      const accion = cola.shift() ?? "fin";
      n += 1;
      return { accion, clave: `${n}` };
    };
  };

  it("sin tomas explica qué falta", async () => {
    await start();
    await proyecto("casa");
    const csrf = await token();
    const res = await post("/editor/casa/editar", { _csrf: csrf });
    expect(res.status).toBe(409);
    expect(res.body).toContain("tomas");
  });

  it("corre el editor en segundo plano aprobando cada paso y deja el avance en /estado", async () => {
    const llamadas: string[][] = [];
    await start({ editor: { runStep: async ({ args }) => (llamadas.push(args), 0), siguiente: pasos(["generar", "aprobar", "generar", "aprobar"]) } });
    await proyecto("casa", { takes: true });
    const csrf = await token();
    const res = await post("/editor/casa/editar", { _csrf: csrf });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa/proceso");
    await Promise.all(pending);
    expect(llamadas).toEqual([["casa"], ["casa", "--aprobar"], ["casa"], ["casa", "--aprobar"]]);
    const estado = JSON.parse((await get("/editor/casa/estado")).body) as { corriendo: boolean; listo: boolean; error: string | null; pasos: unknown[] };
    expect(estado.corriendo).toBe(false);
    expect(estado.error).toBeNull();
    expect(Array.isArray(estado.pasos)).toBe(true);
  });

  it("al aprobar el plan de gráficos con varios ganchos elige el primero; el video ya dibujado se aprueba sin --gancho", async () => {
    const llamadas: string[][] = [];
    await start({ editor: { runStep: async ({ args }) => (llamadas.push(args), 0), siguiente: pasos(["aprobar", "fin", "aprobar"]) } });
    const dir = await proyecto("casa", { takes: true });
    await writeFile(join(dir, "plan-graficos.json"), JSON.stringify({ piezas: [{ id: "gancho", tipo: "gancho-apilado", opciones: [{ lineas: [] }, { lineas: [] }] }] }));
    // The plan waits for approval: pass 4 only «generada» after pass 3 approved.
    await aprobarPasadas(dir, 3);
    let s = (await readState(dir))!;
    s = markGenerated(s, 4, { now: NOW, archivos: [], huellaPlan: "h" });
    await writeState(dir, s);
    const csrf = await token();
    expect((await post("/editor/casa/editar", { _csrf: csrf })).status).toBe(303);
    await Promise.all(pending);
    expect(llamadas[0]).toEqual(["casa", "--aprobar", "--gancho", "1"]);
    // The plan is approved and the video drawn (pass 4 «validada»): --gancho would only redraw, so it goes without.
    s = markValidated(s, 4, { now: NOW, archivos: [], huellaPlan: "h", avisos: [] });
    await writeState(dir, s);
    expect((await post("/editor/casa/editar", { _csrf: csrf })).status).toBe(303);
    await Promise.all(pending);
    expect(llamadas[1]).toEqual(["casa", "--aprobar"]);
  });

  it("usa el estilo del proyecto con --estilo cuando lo guardaste", async () => {
    const llamadas: string[][] = [];
    await start({ editor: { runStep: async ({ args }) => (llamadas.push(args), 0), siguiente: pasos(["generar"]) } });
    const dir = await proyecto("casa", { takes: true });
    const csrf = await token();
    await post("/editor/casa/estilo", { _csrf: csrf, animacion: "resaltado", transicion: "fundido", paleta: "azul", letra: "fina" });
    await post("/editor/casa/editar", { _csrf: csrf });
    await Promise.all(pending);
    const nombres = (await readdir(dir)).filter((f) => /^estilo-proyecto-[0-9a-f]{8}\.json$/.test(f));
    expect(nombres).toHaveLength(1);
    expect(llamadas[0]).toEqual(["casa", "--estilo", join(dir, nombres[0]!)]);
    expect(await readFile(join(dir, nombres[0]!), "utf8")).toBe(await readFile(join(dir, "estilo-proyecto.json"), "utf8"));
  });

  it("cada estilo distinto se guarda con otro nombre, para que el editor note el cambio", async () => {
    await start({ editor: { runStep: async () => 0, siguiente: pasos([]) } });
    const dir = await proyecto("casa", { takes: true });
    const csrf = await token();
    await post("/editor/casa/estilo", { _csrf: csrf, animacion: "resaltado", transicion: "fundido", paleta: "azul", letra: "fina" });
    await post("/editor/casa/estilo", { _csrf: csrf, animacion: "golpe-rebote", transicion: "zoom", paleta: "dorado", letra: "fuerte" });
    const nombres = (await readdir(dir)).filter((f) => /^estilo-proyecto-[0-9a-f]{8}\.json$/.test(f));
    expect(nombres).toHaveLength(2);
  });

  it("si cambias el estilo de un video ya aprobado, Editar vuelve a la primera pasada afectada en vez de fallar", async () => {
    const llamadas: string[][] = [];
    await start({ editor: { runStep: async ({ args }) => (llamadas.push(args), 0), siguiente: pasos(["fin"]) } });
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    await writeEstiloUsado(dir, estiloUsadoDe("actual", DEFAULT_ESTILO, NOW));
    const csrf = await token();
    await post("/editor/casa/estilo", { _csrf: csrf, animacion: "letra-por-letra", transicion: "zoom", paleta: "dorado", letra: "fuerte" });
    await post("/editor/casa/editar", { _csrf: csrf });
    await Promise.all(pending);
    const nuevo = parseEstilo(JSON.parse(await readFile(join(dir, "estilo-proyecto.json"), "utf8")));
    const primera = pasadasAfectadas(DEFAULT_ESTILO, nuevo)[0]!;
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.slice(0, 3)).toEqual(["casa", "--pasada", String(primera)]);
    expect(llamadas[0]).toContain("--estilo");
  });

  it("sin cambio de estilo no pide rehacer nada", async () => {
    const llamadas: string[][] = [];
    await start({ editor: { runStep: async ({ args }) => (llamadas.push(args), 0), siguiente: pasos(["generar"]) } });
    await proyecto("casa", { takes: true });
    const csrf = await token();
    await post("/editor/casa/editar", { _csrf: csrf });
    await Promise.all(pending);
    expect(llamadas).toEqual([["casa"]]);
  });

  it("rechaza una segunda corrida mientras otra sigue en marcha, con un mensaje claro", async () => {
    let soltar!: () => void;
    const frena = new Promise<void>((r) => (soltar = r));
    await start({ editor: { runStep: async () => (await frena, 0), siguiente: pasos(["generar"]) } });
    await proyecto("casa", { takes: true });
    await proyecto("otra", { takes: true });
    const csrf = await token();
    expect((await post("/editor/casa/editar", { _csrf: csrf })).status).toBe(303);
    const segunda = await post("/editor/otra/editar", { _csrf: csrf });
    expect(segunda.status).toBe(409);
    expect(segunda.body).toContain("Ya estoy editando");
    expect((await post("/editor/casa/editar", { _csrf: csrf })).status).toBe(409);
    const enMarcha = JSON.parse((await get("/editor/casa/estado")).body) as { corriendo: boolean };
    expect(enMarcha.corriendo).toBe(true);
    soltar();
    await Promise.all(pending);
    expect((await post("/editor/otra/editar", { _csrf: csrf })).status).toBe(303);
  });

  it("el error que ve la persona no arrastra el ruido del registro (.env, avisos, «Voy a…»)", async () => {
    const log = ".env not found. Continuing without it.\nVoy a dibujar los gráficos y revisarlos. Puede tardar unos minutos.\nAviso: La palabra clave «sala» cae sobre un fondo claro.\nFalló un programa de apoyo: hyperframes superó el tiempo límite\n";
    await start({ editor: { runStep: async ({ logPath }) => (await appendFile(logPath, log), 1), siguiente: pasos(["generar"]) } });
    await proyecto("casa", { takes: true });
    const csrf = await token();
    await post("/editor/casa/editar", { _csrf: csrf });
    await Promise.all(pending);
    const estado = JSON.parse((await get("/editor/casa/estado")).body) as { error: string | null };
    expect(estado.error).toContain("Falló un programa de apoyo");
    expect(estado.error).not.toContain(".env");
    expect(estado.error).not.toContain("Aviso:");
    expect(estado.error).not.toContain("Voy a");
  });

  it("si un paso falla lo cuenta con palabras simples y libera el candado", async () => {
    await start({ editor: { runStep: async ({ logPath }) => (await appendFile(logPath, "linea vieja\nNo encuentro la toma\n"), 1), siguiente: pasos(["generar"]) } });
    await proyecto("casa", { takes: true });
    const csrf = await token();
    await post("/editor/casa/editar", { _csrf: csrf });
    await Promise.all(pending);
    const estado = JSON.parse((await get("/editor/casa/estado")).body) as { corriendo: boolean; error: string | null };
    expect(estado.corriendo).toBe(false);
    expect(estado.error).toContain("No encuentro la toma");
    expect((await get("/editor/casa/proceso")).body).toContain("No encuentro la toma");
  });

  it("el error de la pantalla es la frase simple del editor, sin líneas de comandos", async () => {
    const texto = "Este video se editó con el estilo «actual». Con «x» se reabrirían: gráficos.\nSi quieres seguir con «x»: pnpm run edit casa --estilo x --pasada 4\nPara seguir con el estilo de antes: pnpm run edit casa --estilo actual\n";
    await start({ editor: { runStep: async ({ logPath }) => (await appendFile(logPath, texto), 1), siguiente: pasos(["generar"]) } });
    await proyecto("casa", { takes: true });
    const csrf = await token();
    await post("/editor/casa/editar", { _csrf: csrf });
    await Promise.all(pending);
    const { error } = JSON.parse((await get("/editor/casa/estado")).body) as { error: string };
    expect(error).toContain("Este video se editó con el estilo");
    expect(error).not.toContain("pnpm");
    expect(error).not.toContain("--pasada");
  });

  it("el log arranca limpio en cada corrida y guarda la anterior como editor.log.1", async () => {
    await start({ editor: { runStep: async ({ logPath }) => (await appendFile(logPath, "paso nuevo\n"), 0), siguiente: pasos(["generar"]) } });
    const dir = await proyecto("casa", { takes: true });
    await writeFile(join(dir, "editor.log"), "corrida vieja\n");
    const csrf = await token();
    await post("/editor/casa/editar", { _csrf: csrf });
    await Promise.all(pending);
    const log = await readFile(join(dir, "editor.log"), "utf8");
    expect(log).toContain("paso nuevo");
    expect(log).not.toContain("corrida vieja");
    expect(await readFile(join(dir, "editor.log.1"), "utf8")).toContain("corrida vieja");
  });

  it("si un paso termina bien pero no avanza, se detiene en vez de repetir sin fin", async () => {
    let n = 0;
    await start({ editor: { runStep: async () => (n++, 0), siguiente: async () => ({ accion: "generar", clave: "igual" }) } });
    await proyecto("casa", { takes: true });
    const csrf = await token();
    await post("/editor/casa/editar", { _csrf: csrf });
    await Promise.all(pending);
    expect(n).toBeLessThanOrEqual(2);
    const estado = JSON.parse((await get("/editor/casa/estado")).body) as { error: string | null };
    expect(estado.error).toContain("no avanzó");
  });

  it("subir tomas mientras se edita se rechaza", async () => {
    let soltar!: () => void;
    const frena = new Promise<void>((r) => (soltar = r));
    await start({ editor: { runStep: async () => (await frena, 0), siguiente: pasos(["generar"]) } });
    await proyecto("casa", { takes: true });
    const csrf = await token();
    await post("/editor/casa/editar", { _csrf: csrf });
    expect((await upload("casa", [{ filename: "a.mp4", data: mp4() }], csrf)).status).toBe(409);
    soltar();
    await Promise.all(pending);
  });
});

describe("datos a confirmar", () => {
  const palabras = (t: string[]) => ({ version: 1, duracionS: 30, palabras: t.map((texto, i) => ({ i, texto, inicio: i, fin: i + 0.5 })) });
  async function datos(textos: string[], extra: Record<string, unknown> = {}): Promise<string[]> {
    const dir = await mkdtemp(join(tmpdir(), "datos-"));
    await writeFile(join(dir, "words.json"), JSON.stringify(palabras(textos)));
    for (const [f, v] of Object.entries(extra)) await writeFile(join(dir, f), JSON.stringify(v));
    const linea = await construirLineaDeTiempo(dir);
    await rm(dir, { recursive: true, force: true });
    return linea.datos.map((d) => `${d.etiqueta}: ${d.valor}`);
  }

  it("los conteos sueltos («2,3», «2», «3») no son datos a confirmar", async () => {
    expect(await datos(["tiene", "2", "habitaciones", "y", "3", "baños", "2,3", "veces"])).toEqual([]);
  });
  it("precios, áreas y años sí: con unidad, con 3 o más cifras o con signo de pesos", async () => {
    const d = await datos(["lote", "de", "370", "m²", "por", "$850", "millones", "en", "2026", "son", "2,3", "millones", "y", "5", "hectáreas", "o", "1.500", "metros"]);
    expect(d.map((x) => x.split(": ")[1])).toEqual(["370", "$850", "2026", "2,3", "5", "1.500"]);
  });
  it("las cifras gigantes y los números de las palabras clave en pantalla se listan, sin repetir", async () => {
    const d = await datos(["tiene", "370", "m²"], {
      "plan-graficos.json": { piezas: [{ id: "c", tipo: "cifra-gigante", valor: "370", unidad: { texto: "M²" }, inicio: 1, fin: 2 }, { id: "k", tipo: "palabras-clave", lineas: [{ texto: "5 minutos" }], inicio: 3, fin: 4 }] },
    });
    expect(d).toEqual(["Cifra grande en pantalla: 370 M²", "Número en pantalla: 5 minutos"]);
  });
});

describe("nombres propios del video", () => {
  it("la pantalla de tomas tiene el campo «Nombres propios» con los que ya se guardaron", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true });
    expect((await get("/editor/casa")).body).toContain("Nombres propios");
    await writeFile(join(dir, "vocabulario.json"), JSON.stringify({ nombres: ["La Pradera", "Ruitoque Golf"] }));
    const body = (await get("/editor/casa")).body;
    expect(body).toMatch(/<textarea[^>]*name="nombres"[^>]*>La Pradera\nRuitoque Golf<\/textarea>/);
  });

  it("guardar escribe vocabulario.json del proyecto (uno por línea, sin vacíos ni repetidos) y confirma", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true });
    const csrf = await token();
    const res = await post("/editor/casa/nombres", { _csrf: csrf, nombres: "La Pradera\r\n\n  Ariston \nla pradera\nSofía Mora" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa?guardado=1");
    expect(JSON.parse(await readFile(join(dir, "vocabulario.json"), "utf8"))).toEqual({ nombres: ["La Pradera", "Ariston", "Sofía Mora"] });
  });

  it("vaciar el campo quita los nombres; sin token no guarda; un nombre larguísimo se rechaza", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true });
    const csrf = await token();
    await post("/editor/casa/nombres", { _csrf: csrf, nombres: "Ariston" });
    await post("/editor/casa/nombres", { _csrf: csrf, nombres: "" });
    expect(JSON.parse(await readFile(join(dir, "vocabulario.json"), "utf8"))).toEqual({ nombres: [] });
    expect((await post("/editor/casa/nombres", { nombres: "X" })).status).toBe(403);
    expect((await post("/editor/casa/nombres", { _csrf: csrf, nombres: "x".repeat(200) })).status).toBe(422);
  });

  it("cambiar los nombres de un video ya editado obliga a rehacer desde el principio; dejarlos igual no", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true, pasadas: 1 });
    const csrf = await token();
    await post("/editor/casa/nombres", { _csrf: csrf, nombres: "Ariston" });
    expect((await stat(join(dir, "rehacer.json"))).isFile()).toBe(true);
    await rm(join(dir, "rehacer.json"));
    await post("/editor/casa/nombres", { _csrf: csrf, nombres: "Ariston" });
    await expect(stat(join(dir, "rehacer.json"))).rejects.toThrow();
  });
});

describe("gancho y notas desde la revisión", () => {
  const plan = (opciones: string[]) => JSON.stringify({ piezas: [{ id: "gancho", tipo: "gancho-apilado", opciones: opciones.map((t) => ({ lineas: [{ texto: t }] })) }] });
  const pasos = (acciones: ("generar" | "aprobar" | "fin")[]) => {
    const cola = [...acciones];
    let n = 0;
    return async () => ({ accion: cola.shift() ?? ("fin" as const), clave: `${++n}` });
  };

  it("con varios ganchos en el plan, /revisar deja elegir uno y marca el que está puesto", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    await writeFile(join(dir, "plan-graficos.json"), plan(["Casa soñada", "Tu lote en Girón"]));
    await writeFile(join(dir, "aprobacion-graficos.json"), JSON.stringify({ version: 1, planHuella: "x", gancho: 2, fecha: NOW.toISOString() }));
    const body = (await get("/editor/casa/revisar")).body;
    expect(body).toContain("Elige el gancho");
    expect(body).toContain("Casa soñada");
    expect(body).toMatch(/name="gancho" value="2" checked/);
    expect(body).toContain('action="/editor/casa/gancho"');
  });

  it("con un solo gancho (o ninguno) no muestra el selector", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    await writeFile(join(dir, "plan-graficos.json"), plan(["Solo uno"]));
    expect((await get("/editor/casa/revisar")).body).not.toContain("Elige el gancho");
  });

  it("elegir otro gancho vuelve a correr desde los gráficos con --gancho N y sigue hasta el final", async () => {
    const llamadas: string[][] = [];
    await start({ editor: { runStep: async ({ args }) => (llamadas.push(args), 0), siguiente: pasos(["generar", "fin"]) } });
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    await writeFile(join(dir, "plan-graficos.json"), plan(["A", "B", "C"]));
    const csrf = await token();
    const res = await post("/editor/casa/gancho", { _csrf: csrf, gancho: "3" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa/proceso");
    await Promise.all(pending);
    expect(llamadas[0]).toEqual(["casa", "--gancho", "3"]);
  });

  it("un gancho que no existe se rechaza y no corre nada", async () => {
    const llamadas: string[][] = [];
    await start({ editor: { runStep: async ({ args }) => (llamadas.push(args), 0), siguiente: pasos(["fin"]) } });
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    await writeFile(join(dir, "plan-graficos.json"), plan(["A", "B"]));
    const csrf = await token();
    for (const g of ["0", "3", "x", ""]) expect((await post("/editor/casa/gancho", { _csrf: csrf, gancho: g })).status).toBe(422);
    expect((await post("/editor/casa/gancho", { gancho: "1" })).status).toBe(403);
    expect(llamadas).toEqual([]);
  });

  it("las notas pendientes se aplican con el botón «Rehacer con mis notas»: corre desde la parte más temprana elegida", async () => {
    const llamadas: string[][] = [];
    await start({ editor: { runStep: async ({ args }) => (llamadas.push(args), 0), siguiente: pasos(["fin"]) } });
    await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    const csrf = await token();
    expect((await post("/editor/casa/rehacer-notas", { _csrf: csrf })).status).toBe(409);
    await post("/editor/casa/nota", { _csrf: csrf, texto: "Que el precio salga más tiempo", pasada: "4" });
    await post("/editor/casa/nota", { _csrf: csrf, texto: "Cortes más rápidos", pasada: "1" });
    const body = (await get("/editor/casa/revisar")).body;
    expect(body).toContain("Rehacer con mis notas");
    expect(body).not.toContain("en la terminal");
    const res = await post("/editor/casa/rehacer-notas", { _csrf: csrf });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa/proceso");
    await Promise.all(pending);
    expect(llamadas[0]).toEqual(["casa", "--pasada", "1"]);
  });

  it("«Rehacer con mis notas» con otro video editándose: avisa y NO gasta las notas ni cambia el estilo del proyecto", async () => {
    let soltar!: () => void;
    const frena = new Promise<void>((r) => (soltar = r));
    await start({ editor: { runStep: async () => (await frena, 0), siguiente: pasos(["generar"]) } });
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    await proyecto("otra", { takes: true });
    const csrf = await token();
    await post("/editor/casa/nota", { _csrf: csrf, texto: "subtítulos más grandes", pasada: "" });
    expect((await post("/editor/otra/editar", { _csrf: csrf })).status).toBe(303);
    const res = await post("/editor/casa/rehacer-notas", { _csrf: csrf });
    expect(res.status).toBe(409);
    expect(res.body).toContain("Ya estoy editando otro video");
    // nothing was consumed: the note still waits and the project's style was not rewritten
    expect((await readNotas(dir)).notas.map((n) => n.estado)).toEqual(["pendiente"]);
    expect(existsSync(join(dir, "estilo-proyecto.json"))).toBe(false);
    expect(existsSync(join(dir, "ajuste-fino.json"))).toBe(false);
    soltar();
    await Promise.all(pending);
    // and once the other video is done the same notes apply
    expect((await post("/editor/casa/rehacer-notas", { _csrf: csrf })).status).toBe(303);
    await Promise.all(pending);
    expect((await readNotas(dir)).notas.map((n) => n.estado)).toEqual(["aplicada"]);
  });

  it("una nota sin parte elegida rehace desde el principio", async () => {
    const llamadas: string[][] = [];
    await start({ editor: { runStep: async ({ args }) => (llamadas.push(args), 0), siguiente: pasos(["fin"]) } });
    await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    const csrf = await token();
    await post("/editor/casa/nota", { _csrf: csrf, texto: "Algo no me gusta", pasada: "" });
    await post("/editor/casa/rehacer-notas", { _csrf: csrf });
    await Promise.all(pending);
    expect(llamadas[0]).toEqual(["casa", "--pasada", "1"]);
  });
});

describe("estado de la edición", () => {
  it("la pantalla Editando puede consultar el avance a este mismo panel (connect-src 'self') y ninguna otra amplía la política", async () => {
    await start();
    await proyecto("casa", { takes: true });
    expect(String((await get("/editor/casa/proceso")).headers["content-security-policy"])).toContain("connect-src 'self'");
    expect(String((await get("/editor")).headers["content-security-policy"])).not.toContain("connect-src");
  });

  it("lee estado.json y apoyo-estado.json para la barra de avance", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true });
    let s = newState({ scriptId: "casa", toma: { archivo: "x.mp4", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true }, now: NOW });
    s = markGenerated(s, 1, { now: NOW, archivos: [], huellaPlan: "h" });
    s = markValidated(s, 1, { now: NOW, archivos: [], huellaPlan: "h", avisos: [] });
    s = approve(s, 1, { now: NOW, huellaPlan: "h" });
    await writeState(dir, s);
    const e = JSON.parse((await get("/editor/casa/estado")).body) as { pct: number; listo: boolean; pasos: { id: string; estado: string }[] };
    expect(e.listo).toBe(false);
    expect(e.pct).toBeGreaterThan(0);
    expect(e.pasos.find((p) => p.id === "cortes")?.estado).toBe("hecho");
    expect(e.pasos.find((p) => p.id === "graficos")?.estado).toBe("pendiente");
  });

  it("siguienteAccion: genera, aprueba lo validado y termina cuando todo está aprobado", async () => {
    const dir = await proyecto("casa");
    expect((await siguienteAccion(dir)).accion).toBe("generar");
    let s = newState({ scriptId: "casa", toma: { archivo: "x.mp4", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true }, now: NOW });
    s = markGenerated(s, 1, { now: NOW, archivos: [], huellaPlan: "h" });
    await writeState(dir, s);
    expect((await siguienteAccion(dir)).accion).toBe("generar");
    s = markValidated(s, 1, { now: NOW, archivos: [], huellaPlan: "h", avisos: [] });
    await writeState(dir, s);
    expect((await siguienteAccion(dir)).accion).toBe("aprobar");
    s = approve(s, 1, { now: NOW, huellaPlan: "h" });
    await writeState(dir, s);
    expect((await siguienteAccion(dir)).accion).toBe("generar");
  });
});

describe("avisos con nombres de tomas", () => {
  it("el detalle de cada paso dice «Toma 2» en vez del nombre del archivo", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true });
    let s = newState({ scriptId: "casa", toma: { archivo: "x.mp4", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true }, now: NOW });
    s = markGenerated(s, 1, { now: NOW, archivos: [], huellaPlan: "h" });
    s = markValidated(s, 1, { now: NOW, archivos: [], huellaPlan: "h", avisos: ["Usé como tomas de apoyo «toma-2-7df7eba7d251.mp4», «toma-10-4554a71ef196.mov»."] });
    await writeState(dir, s);
    const e = JSON.parse((await get("/editor/casa/estado")).body) as { pasos: { detalle: string }[] };
    expect(e.pasos[0]?.detalle).toContain("«Toma 2», «Toma 10»");
    expect(e.pasos[0]?.detalle).not.toContain("toma-2-");
  });
});

describe("avisos técnicos del editor", () => {
  it("los ajustes internos de las palabras grandes y del sonido (segundos, efectos) no se le muestran al cliente", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true });
    let s = newState({ scriptId: "casa", toma: { archivo: "x.mp4", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true }, now: NOW });
    for (let n = 1; n <= 5; n += 1) {
      s = markGenerated(s, n, { now: NOW, archivos: [], huellaPlan: "h" });
      s = markValidated(s, n, { now: NOW, archivos: [], huellaPlan: "h", avisos: [n === 4 ? "El armado del gancho dura 1,13 s" : n === 5 ? "Quité el efecto del corte en 8.39 s" : "Usé la toma"] });
      s = approve(s, n, { now: NOW, huellaPlan: "h" });
    }
    await writeState(dir, s);
    const e = JSON.parse((await get("/editor/casa/estado")).body) as { pasos: { id: string; detalle: string }[] };
    const por = Object.fromEntries(e.pasos.map((p) => [p.id, p.detalle]));
    expect(por.graficos).toBe("");
    expect(por.sonido).toBe("");
    expect(por.cortes).toContain("Usé la toma");
  });
});

describe("revisar y aprobar", () => {
  it("sin video final avisa que falta editar", async () => {
    await start();
    await proyecto("casa", { takes: true });
    const res = await get("/editor/casa/revisar");
    expect(res.status).toBe(200);
    expect(res.body).toContain("Todavía no hay video");
    expect(res.body).not.toContain("Aprobar reel");
  });

  it("muestra el video, las pistas, las palabras clave, los datos a confirmar y las notas", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    await writeFile(join(dir, "words.json"), JSON.stringify({ version: 1, duracionS: 20, palabras: [{ i: 0, texto: "tiene", inicio: 0.5, fin: 1 }, { i: 1, texto: "370", inicio: 10, fin: 11 }] }));
    await writeFile(join(dir, "subtitulos.json"), JSON.stringify({ version: 1, eventos: [{ id: 0, texto: "cabaña", palabras: [0], inicio: 1, fin: 2, clave: true }, { id: 1, texto: "de", palabras: [1], inicio: 3, fin: 3.5 }] }));
    await writeFile(join(dir, "apoyos.json"), JSON.stringify([{ ini: 4, fin: 6, archivo: "/x/MVI_3153.MP4", desde: 0 }]));
    await writeFile(join(dir, "plan-graficos.json"), JSON.stringify({ piezas: [{ id: "cifra-1", tipo: "cifra-gigante", valor: "370", unidad: { texto: "M²", palabras: [1] }, inicio: 10, fin: 12 }] }));
    await writeFile(join(dir, "plan-sonido.json"), JSON.stringify({ duracionS: 20, eventos: [{ id: "corte-1", t: 4, tipo: "corte", sonido: "whoosh" }] }));
    const res = await get("/editor/casa/revisar");
    expect(res.status).toBe(200);
    expect(res.body).toContain("/editor/casa/video");
    expect(res.body).toContain("cabaña");
    expect(res.body).toContain("370 M²");
    expect(res.body).toContain("Datos a confirmar");
    expect(res.body).toContain("<textarea");
    expect(res.body).toContain("Aprobar reel");
    for (const pista of ["Textos", "Video", "Voz", "Efectos"]) expect(res.body).toContain(pista);
    expect(res.body).toContain("MVI_3153");
    expect(res.body).toContain("Habla");
    expect(res.body).not.toContain("ella hablando");
    expect(res.headers["content-security-policy"]).toContain("media-src 'self'");
  });

  it("la pantalla de revisar nombra las tomas «Toma N», lista las palabras clave del plan de gráficos y limpia la puntuación de los números que sí importan", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    await writeFile(join(dir, "words.json"), JSON.stringify({ version: 1, duracionS: 20, palabras: [{ i: 0, texto: "850,", inicio: 0.5, fin: 1 }, { i: 1, texto: "2026...", inicio: 2, fin: 3 }] }));
    await writeFile(join(dir, "apoyos.json"), JSON.stringify([{ ini: 4, fin: 6, archivo: "/x/tomas/toma-2-7df7eba7d251.mp4", desde: 0 }]));
    await writeFile(join(dir, "plan-graficos.json"), JSON.stringify({ piezas: [{ id: "clave-1", tipo: "palabras-clave", lineas: [{ i: 9, texto: "la" }, { i: 10, texto: "Pradera" }], inicio: 3.1, fin: 3.8 }] }));
    const timeline = await construirLineaDeTiempo(dir);
    expect(timeline.video.map((t) => t.texto)).toContain("Toma 2");
    expect(timeline.claves.map((c) => c.texto)).toContain("la Pradera");
    expect(timeline.datos.map((d) => d.valor)).toEqual(["850", "2026"]);
  });

  it("una vez aprobado dice la fecha con palabras, no en formato técnico", async () => {
    await start();
    await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    const csrf = await token();
    await post("/editor/casa/aprobar", { _csrf: csrf });
    const body = (await get("/editor/casa/revisar")).body;
    expect(body).toMatch(/Aprobado el \d{1,2} de [a-záéíóú]+ de \d{4}/);
    expect(body).not.toMatch(/Aprobado el \d{4}-\d{2}-\d{2}/);
  });

  it("guarda una nota de edición con el módulo de notas", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true, final: true });
    const csrf = await token();
    const res = await post("/editor/casa/nota", { _csrf: csrf, texto: "Que el precio salga más tiempo", pasada: "4" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa/revisar?guardado=1");
    const notas = await readNotas(dir);
    expect(notas.notas).toHaveLength(1);
    expect(notas.notas[0]).toMatchObject({ texto: "Que el precio salga más tiempo", pasada: 4, estado: "pendiente" });
    expect((await get("/editor/casa/revisar?guardado=1")).body).toContain("Guardado ✓");
    expect((await get("/editor/casa/revisar")).body).toContain("Que el precio salga más tiempo");
    expect((await post("/editor/casa/nota", { _csrf: csrf, texto: "   ", pasada: "4" })).status).toBe(422);
    expect((await post("/editor/casa/nota", { _csrf: csrf, texto: "algo", pasada: "9" })).status).toBe(422);
  });

  it("las notas de subtítulos y sonido se guardan para aplicarse; lo que no entiende queda dicho, no ignorado", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true, final: true });
    const csrf = await token();
    expect((await post("/editor/casa/nota", { _csrf: csrf, texto: "Que la música suene más bajita", pasada: "5" })).status).toBe(303);
    expect((await post("/editor/casa/nota", { _csrf: csrf, texto: "subtítulos más grandes", pasada: "" })).status).toBe(303);
    expect((await post("/editor/casa/nota", { _csrf: csrf, texto: "que se vea más elegante", pasada: "3" })).status).toBe(303);
    const notas = (await readNotas(dir)).notas;
    expect(notas.map((n) => [n.pasada, n.estado])).toEqual([[5, "pendiente"], [3, "pendiente"], [null, "sin-pasada"]]);
    expect(notas[2]!.motivo).toContain("No supe aplicar esta nota");
    expect((await get("/editor/casa/revisar")).body).toContain("No supe aplicar esta nota");
  });

  it("los arreglos finos esperan a que el video esté terminado", async () => {
    await start();
    await proyecto("casa", { takes: true, final: true });
    const csrf = await token();
    const res = await post("/editor/casa/fino", { _csrf: csrf, tipo: "nada" });
    expect(res.status).toBe(409);
  });

  it("aprobar marca el proyecto como aprobado y NO publica", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    const csrf = await token();
    const res = await post("/editor/casa/aprobar", { _csrf: csrf });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa/revisar");
    const marca = JSON.parse(await readFile(join(dir, "aprobado.json"), "utf8")) as { aprobado: string };
    expect(marca.aprobado).toBe(NOW.toISOString());
    expect(await latestPublication(db, "reel", "casa")).toBeNull();
    const page = await get("/editor/casa/revisar");
    expect(page.body).toContain("Aprobado");
    expect(page.body).toContain("nunca publico solo");
    expect(page.body).not.toContain("Aprobar reel");
  });

  it("no aprueba sin video final ni sin token", async () => {
    await start();
    await proyecto("casa", { takes: true });
    const csrf = await token();
    expect((await post("/editor/casa/aprobar", { _csrf: csrf })).status).toBe(409);
    await proyecto("lista", { takes: true, final: true, pasadas: 5 });
    expect((await post("/editor/lista/aprobar", { _csrf: "x".repeat(64) })).status).toBe(403);
  });

  it("no aprueba un FINAL.mp4 viejo si alguna pasada quedó sin aprobar, y la vista esconde el botón", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 3 });
    const csrf = await token();
    const res = await post("/editor/casa/aprobar", { _csrf: csrf });
    expect(res.status).toBe(409);
    expect(res.body).toContain("pasadas");
    await expect(stat(join(dir, "aprobado.json"))).rejects.toThrow();
    const page = await get("/editor/casa/revisar");
    expect(page.body).not.toContain("Aprobar reel");
    expect(page.body).toContain("no terminó");
  });

  it("tampoco aprueba si las tomas de apoyo esperan tu aprobación", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    await writeFile(join(dir, "apoyo-estado.json"), JSON.stringify({ version: 1, estado: "generada", huella: "h", huellaEntradas: "e", archivos: [], avisos: [], actualizado: NOW.toISOString() }));
    const csrf = await token();
    expect((await post("/editor/casa/aprobar", { _csrf: csrf })).status).toBe(409);
    expect((await get("/editor/casa/revisar")).body).not.toContain("Aprobar reel");
  });
});

describe("descargar el video", () => {
  it("sirve FINAL.mp4 como descarga con el nombre del proyecto cuando la edición está completa", async () => {
    await start();
    await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    expect((await get("/editor/casa/revisar")).body).toContain("/editor/casa/descargar");
    const res = await get("/editor/casa/descargar");
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toBe('attachment; filename="casa.mp4"');
    expect(res.headers["content-type"]).toBe("video/mp4");
    const rango = await get("/editor/casa/descargar", { range: "bytes=0-3" });
    expect(rango.status).toBe(206);
  });

  it("si la edición no está completa avisa con 409 y la vista no ofrece el botón", async () => {
    await start();
    await proyecto("casa", { takes: true, final: true, pasadas: 3 });
    const res = await get("/editor/casa/descargar");
    expect(res.status).toBe(409);
    expect(res.headers["content-disposition"]).toBeUndefined();
    expect((await get("/editor/casa/revisar")).body).not.toContain("/editor/casa/descargar");
    await proyecto("sin-final", { takes: true });
    expect((await get("/editor/sin-final/descargar")).status).toBe(409);
    expect((await get("/editor/nada/descargar")).status).toBe(404);
  });
});

describe("borrar una toma", () => {
  const nombre = "toma-1-aaaa.mp4";
  const manifestTomas = async (dir: string) => (JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as { takes: unknown[] }).takes;

  it("la pantalla de tomas ofrece borrar con confirmación", async () => {
    await start();
    await proyecto("casa", { takes: true });
    const page = await get("/editor/casa");
    expect(page.body).toContain("/editor/casa/tomas/borrar");
    expect(page.body).toContain("confirm(");
    expect(page.body).toContain("Borrar toma");
  });

  it("lista las tomas en orden natural (2 antes que 10), con nombre «Toma N» y el botón de borrar dentro de cada tarjeta", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true });
    for (const n of [2, 10]) await writeFile(join(dir, "tomas", `toma-${n}-bbbb.mp4`), mp4(n));
    const body = (await get("/editor/casa")).body;
    expect(body.indexOf("Toma 1<")).toBeGreaterThan(-1);
    expect(body.indexOf("Toma 2<")).toBeLessThan(body.indexOf("Toma 10<"));
    expect(body).not.toContain("bbbb.mp4</span>");
    // Each delete button lives in its card (form attribute), so the page has no loose wall of delete buttons.
    expect(body).toMatch(/<button[^>]*form="borrar-0"[^>]*>Borrar<\/button>/);
    expect(body).toContain('aria-label="Borrar toma 2"');
  });

  it("mueve la toma a papelera, la saca del manifest y no la borra de verdad", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true });
    const csrf = await token();
    const res = await post("/editor/casa/tomas/borrar", { _csrf: csrf, toma: nombre });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa");
    await expect(stat(join(dir, "tomas", nombre))).rejects.toThrow();
    expect((await stat(join(dir, "papelera", nombre))).isFile()).toBe(true);
    expect(await manifestTomas(dir)).toHaveLength(0);
    expect((await get("/editor/casa")).body).toContain("Todavía no has subido tomas");
  });

  it("no acepta nombres que no son de este video, ni recorridos de carpeta, ni sin token", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true });
    const csrf = await token();
    for (const toma of ["otra.mp4", "../manifest.json", "..%2fmanifest.json", join(dir, "tomas", nombre), ""]) {
      const res = await post("/editor/casa/tomas/borrar", { _csrf: csrf, toma });
      expect([404, 422], toma).toContain(res.status);
    }
    expect((await post("/editor/casa/tomas/borrar", { _csrf: "x".repeat(64), toma: nombre })).status).toBe(403);
    expect((await post("/editor/nada/tomas/borrar", { _csrf: csrf, toma: nombre })).status).toBe(404);
    expect((await stat(join(dir, "tomas", nombre))).isFile()).toBe(true);
    expect(await manifestTomas(dir)).toHaveLength(1);
  });

  it("con pasadas ya aprobadas avisa que hay que rehacer y el próximo «Editar» arranca desde la pasada 1", async () => {
    const llamadas: string[][] = [];
    await start({ editor: { runStep: async ({ args }) => (llamadas.push(args), 0), siguiente: async () => ({ accion: "fin", clave: "x" }) } });
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    await writeFile(join(dir, "aprobado.json"), "{}");
    const csrf = await token();
    expect((await post("/editor/casa/tomas/borrar", { _csrf: csrf, toma: nombre })).status).toBe(303);
    const page = await get("/editor/casa");
    expect(page.body).toContain("rehacer");
    await expect(stat(join(dir, "aprobado.json"))).rejects.toThrow();
    const estado = JSON.parse((await get("/editor/casa/estado")).body) as { completo: boolean };
    expect(estado.completo).toBe(false);
    expect((await get("/editor/casa/descargar")).status).toBe(409);
    await upload("casa", [{ filename: "nueva.mp4", data: mp4(3) }], csrf);
    expect((await post("/editor/casa/editar", { _csrf: csrf })).status).toBe(303);
    await Promise.all(pending);
    expect(llamadas[0]).toEqual(["casa", "--pasada", "1"]);
    expect((await get("/editor/casa")).body).not.toContain("rehacer");
  });

  it("subir una toma con pasadas aprobadas también obliga a rehacer", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    await writeFile(join(dir, "aprobado.json"), "{}");
    const csrf = await token();
    expect((await upload("casa", [{ filename: "nueva.mp4", data: mp4(3) }], csrf)).status).toBe(303);
    expect((await stat(join(dir, "rehacer.json"))).isFile()).toBe(true);
    await expect(stat(join(dir, "aprobado.json"))).rejects.toThrow();
    expect((await get("/editor/casa")).body).toContain("rehacer");
    expect((await get("/editor/casa/descargar")).status).toBe(409);
  });

  it("subir o borrar una toma con pasadas ya hechas pero sin aprobar también obliga a rehacer", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true, final: true });
    await generarPasadas(dir, 3);
    const csrf = await token();
    expect((await upload("casa", [{ filename: "nueva.mp4", data: mp4(3) }], csrf)).status).toBe(303);
    expect((await stat(join(dir, "rehacer.json"))).isFile()).toBe(true);
    expect((await get("/editor/casa/descargar")).status).toBe(409);
    const estado = JSON.parse((await get("/editor/casa/estado")).body) as { listo: boolean; completo: boolean };
    expect(estado.listo).toBe(false);
    expect(estado.completo).toBe(false);
  });

  it("si la edición falla antes de rehacer la pasada 1, el aviso de rehacer sigue y el próximo «Editar» vuelve a empezar de cero", async () => {
    const llamadas: string[][] = [];
    let codigo = 1;
    await start({ editor: { runStep: async ({ args }) => (llamadas.push(args), codigo), siguiente: async () => ({ accion: "fin", clave: "x" }) } });
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    const csrf = await token();
    await upload("casa", [{ filename: "nueva.mp4", data: mp4(3) }], csrf);
    expect((await post("/editor/casa/editar", { _csrf: csrf })).status).toBe(303);
    await Promise.all(pending);
    expect((await stat(join(dir, "rehacer.json"))).isFile()).toBe(true);
    codigo = 0;
    expect((await post("/editor/casa/editar", { _csrf: csrf })).status).toBe(303);
    await Promise.all(pending);
    expect(llamadas.map((a) => a.join(" "))).toEqual(["casa --pasada 1", "casa --pasada 1"]);
    await expect(stat(join(dir, "rehacer.json"))).rejects.toThrow();
  });

  it("subir una toma sin pasadas aprobadas no pide rehacer", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true });
    const csrf = await token();
    await upload("casa", [{ filename: "nueva.mp4", data: mp4(3) }], csrf);
    await expect(stat(join(dir, "rehacer.json"))).rejects.toThrow();
  });

  it("mientras el video se edita rechaza borrar y subir con un 409 amable", async () => {
    let soltar: () => void = () => undefined;
    const bloqueo = new Promise<void>((r) => (soltar = r));
    await start({ editor: { runStep: async () => (await bloqueo, 0), siguiente: async () => ({ accion: "generar", clave: "1" }) } });
    const dir = await proyecto("casa", { takes: true });
    const csrf = await token();
    expect((await post("/editor/casa/editar", { _csrf: csrf })).status).toBe(303);
    const borrar = await post("/editor/casa/tomas/borrar", { _csrf: csrf, toma: nombre });
    expect(borrar.status).toBe(409);
    expect(borrar.body).toContain("editando");
    expect((await upload("casa", [{ filename: "x.mp4", data: mp4(4) }], csrf)).status).toBe(409);
    expect((await stat(join(dir, "tomas", nombre))).isFile()).toBe(true);
    soltar();
    await Promise.all(pending);
  });
});

describe("opciones del estilo", () => {
  it("cada letra apunta a un archivo de fuente que existe en el proyecto", async () => {
    for (const l of LETRAS_UI) {
      const donde = [join("brand", "recursos", "fuentes", l.archivo), join("assets", "fonts", l.archivo)];
      const hay = await Promise.all(donde.map((p) => stat(p).then(() => true, () => false)));
      expect(hay.some(Boolean), l.archivo).toBe(true);
    }
  });
});

describe("idioma del video", () => {
  it("la pantalla de tomas deja elegir el idioma y se guarda en proyecto.json", async () => {
    await start();
    await proyecto("casa");
    const csrf = await token();
    const page = await get("/editor/casa");
    expect(page.body).toContain("Idioma del video");
    expect(page.body).toContain('value="en"');
    const res = await post("/editor/casa/idioma", { _csrf: csrf, idioma: "en" });
    expect(res.status).toBe(303);
    const p = JSON.parse(await readFile(join(exportRoot, "casa", "proyecto.json"), "utf8")) as { nombre: string; idioma: string };
    expect(p).toMatchObject({ nombre: "casa", idioma: "en" });
    expect((await get("/editor/casa")).body).toMatch(/<option value="en"[^>]*selected/);
  });
  it("rechaza un idioma que no existe y cambiarlo sobre pasadas aprobadas obliga a rehacer", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true, pasadas: 1 });
    const csrf = await token();
    expect((await post("/editor/casa/idioma", { _csrf: csrf, idioma: "xx" })).status).toBe(422);
    await post("/editor/casa/idioma", { _csrf: csrf, idioma: "pt" });
    await stat(join(dir, "rehacer.json"));
  });
});

describe("mover carpetas del editor", () => {
  it("si el sistema dice que la carpeta está en uso (EPERM/EBUSY), da un 409 en español y no un 500", async () => {
    const { moverCarpeta } = await import("../../src/panel/editor.ts");
    for (const code of ["EPERM", "EBUSY", "EACCES"]) {
      const falla = () => Promise.reject(Object.assign(new Error("x"), { code }));
      let status = 0;
      let mensaje = "";
      const fail = (s: number, m: string): never => {
        status = s;
        mensaje = m;
        throw new Error(m);
      };
      await expect(moverCarpeta("a", "b", fail, falla)).rejects.toThrow();
      expect(status).toBe(409);
      expect(mensaje).toBe("Cierra el video o el explorador que lo tenga abierto y reintenta.");
    }
  });
  it("si el destino ya existe con cosas dentro (ENOTEMPTY/EEXIST), avisa con un 409 en español", async () => {
    const { moverCarpeta } = await import("../../src/panel/editor.ts");
    for (const code of ["ENOTEMPTY", "EEXIST"]) {
      let status = 0;
      const fail = (s: number, m: string): never => {
        status = s;
        throw new Error(m);
      };
      await expect(moverCarpeta("a", "b", fail, () => Promise.reject(Object.assign(new Error("x"), { code })))).rejects.toThrow(/ya hay un video/i);
      expect(status).toBe(409);
    }
  });
  it("otros errores siguen su camino", async () => {
    const { moverCarpeta } = await import("../../src/panel/editor.ts");
    const boom = new Error("disco lleno");
    await expect(moverCarpeta("a", "b", (() => { throw new Error("no"); }) as never, () => Promise.reject(boom))).rejects.toBe(boom);
  });
});

describe("tablero de proyectos", () => {
  it("pone cada video en su columna", async () => {
    await start();
    await proyecto("sin-tomas");
    await proyecto("con-tomas", { takes: true });
    await proyecto("a-revisar", { takes: true, final: true, pasadas: 5 });
    const aprobado = await proyecto("terminado", { takes: true, final: true, pasadas: 5 });
    await writeFile(join(aprobado, "aprobado.json"), JSON.stringify({ aprobado: NOW.toISOString() }));
    const res = await get("/editor/tablero");
    expect(res.status).toBe(200);
    const col = (nombre: string) => {
      const i = res.body.indexOf(`data-columna="${nombre}"`);
      expect(i).toBeGreaterThan(-1);
      const sig = res.body.indexOf('data-columna="', i + 10);
      return res.body.slice(i, sig === -1 ? undefined : sig);
    };
    expect(col("por-editar")).toContain("/editor/sin-tomas");
    expect(col("por-editar")).toContain("/editor/con-tomas");
    expect(col("para-revisar")).toContain("/editor/a-revisar");
    expect(col("terminados")).toContain("/editor/terminado");
    expect(col("terminados")).not.toContain("/editor/a-revisar");
    expect(col("editando")).not.toContain("/editor/");
  });

  it("la tarjeta usa el video final como miniatura, o una toma, o nada (sin generar cuadros)", async () => {
    await start();
    await proyecto("con-final", { takes: true, final: true, pasadas: 5 });
    await proyecto("solo-tomas", { takes: true });
    await proyecto("vacio");
    const res = await get("/editor/tablero");
    expect(res.body).toContain('src="/editor/con-final/video#t=0.5"');
    expect(res.body).toContain('src="/editor/solo-tomas/toma/toma-1-aaaa.mp4#t=1"');
    expect(res.headers["content-security-policy"]).toContain("media-src 'self'");
  });

  it("«tablero» no se puede usar como nombre de un video", async () => {
    await start();
    const csrf = await token();
    expect((await post("/editor/nuevo", { _csrf: csrf, nombre: "Tablero" })).status).toBe(422);
  });

  it("duplicar crea un video nuevo por editar, con las tomas y sin los renders", async () => {
    await start();
    const dir = await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    await writeFile(join(dir, "estilo-proyecto.json"), "{}");
    const csrf = await token();
    const res = await post("/editor/casa/duplicar", { _csrf: csrf });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa-copia");
    const nuevo = join(exportRoot, "casa-copia");
    expect(await readFile(join(nuevo, "tomas", "toma-1-aaaa.mp4"))).toEqual(mp4());
    expect(JSON.parse(await readFile(join(nuevo, "manifest.json"), "utf8")).takes[0].path).toBe(join(nuevo, "tomas", "toma-1-aaaa.mp4"));
    await expect(stat(join(nuevo, "FINAL.mp4"))).rejects.toThrow();
    await expect(stat(join(nuevo, "estado.json"))).rejects.toThrow();
    expect(await stat(join(nuevo, "estilo-proyecto.json"))).toBeTruthy();
    expect(await stat(join(dir, "FINAL.mp4"))).toBeTruthy();
    const tablero = await get("/editor/tablero");
    const i = tablero.body.indexOf('data-columna="por-editar"');
    expect(tablero.body.slice(i, tablero.body.indexOf('data-columna="editando"'))).toContain("/editor/casa-copia");
  });

  it("duplicar exige el token y un video que exista", async () => {
    await start();
    await proyecto("casa", { takes: true });
    const csrf = await token();
    expect((await post("/editor/casa/duplicar", { _csrf: "x".repeat(64) })).status).toBe(403);
    expect((await post("/editor/no-existe/duplicar", { _csrf: csrf })).status).toBe(404);
    expect((await post("/editor/_archivo/duplicar", { _csrf: csrf })).status).toBe(404);
  });
});

describe("sonido elegible", () => {
  async function conMusica(archivos: Record<string, string> = { "tema-b.mp3": "BBBB", "tema-a.wav": "AAAA" }, extra: Partial<PanelOptions> = {}): Promise<string> {
    const brand = await tmpBrandDir();
    const carpeta = join(brand, "recursos", "musica");
    await mkdir(carpeta, { recursive: true });
    for (const [n, c] of Object.entries(archivos)) await writeFile(join(carpeta, n), c);
    await writeFile(join(brand, "recursos", "secreto.mp3"), "SECRETO");
    await start({ brandDir: brand, ...extra });
    return brand;
  }
  const manifestDe = async (id: string) => JSON.parse(await readFile(join(exportRoot, id, "manifest.json"), "utf8")) as { takes: unknown[]; sonido?: Record<string, unknown> };

  it("la pantalla de estilo ofrece la sintetizada, los archivos del cliente, sin música y el volumen", async () => {
    await conMusica();
    await proyecto("casa", { takes: true });
    const res = await get("/editor/casa/estilo");
    expect(res.status).toBe(200);
    expect(res.body).toContain('action="/editor/casa/sonido"');
    expect(res.body).toContain('value="sintetizada"');
    expect(res.body).toContain('value="ninguna"');
    expect(res.body).toContain('value="archivo:tema-a.wav"');
    expect(res.body).toContain('value="archivo:tema-b.mp3"');
    expect(res.body.indexOf("tema-a.wav")).toBeLessThan(res.body.indexOf("tema-b.mp3"));
    expect(res.body).toContain('src="/editor/casa/musica/tema-a.wav"');
    expect(res.body).toContain('src="/editor/casa/musica-sintetizada.wav"');
    for (const v of ["baja", "media", "alta"]) expect(res.body).toContain(`name="volumen" value="${v}"`);
    expect(res.headers["content-security-policy"]).toContain("media-src 'self'");
  });

  it("sin archivos del cliente avisa dónde ponerlos", async () => {
    await conMusica({});
    await proyecto("casa", { takes: true });
    expect((await get("/editor/casa/estilo")).body).toContain("recursos/musica");
  });

  it("escucha un archivo del cliente, solo de su carpeta", async () => {
    await conMusica();
    await proyecto("casa", { takes: true });
    const ok = await get("/editor/casa/musica/tema-a.wav");
    expect(ok.status).toBe(200);
    expect(ok.headers["content-type"]).toContain("audio/");
    expect(ok.body).toBe("AAAA");
    for (const malo of ["..%2Fsecreto.mp3", "..%2F..%2Fsecreto.mp3", "%2e%2e%2Fsecreto.mp3", "secreto.mp3", "no-esta.mp3", "tema-a.wav%00.mp3", "..%5Csecreto.mp3"]) {
      expect((await get(`/editor/casa/musica/${malo}`)).status, malo).toBe(404);
    }
    expect((await get("/editor/no-existe/musica/tema-a.wav")).status).toBe(404);
  });

  it("la muestra de la música sintetizada es un WAV", async () => {
    await conMusica();
    await proyecto("casa", { takes: true });
    const res = await request("GET", "/editor/casa/musica-sintetizada.wav");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("audio/wav");
    expect(res.body.startsWith("RIFF")).toBe(true);
  });

  it("guarda la elección en el manifest sin perder las tomas", async () => {
    await conMusica();
    await proyecto("casa", { takes: true });
    const csrf = await token();
    const res = await post("/editor/casa/sonido", { _csrf: csrf, musica: "archivo:tema-b.mp3", volumen: "alta", efectos: "no" });
    expect(res.status).toBe(303);
    const m = await manifestDe("casa");
    expect(m.takes).toHaveLength(1);
    expect(m.sonido).toEqual({ musica: { modo: "archivo", archivo: "tema-b.mp3" }, volumen: "alta", efectos: false });
    // Lo guardado es lo que lee la pasada de sonido.
    const { leerSonidoDelProyecto } = await import("../../src/edit/sonido-proyecto.ts");
    expect(await leerSonidoDelProyecto(join(exportRoot, "casa"))).toEqual({ musica: { modo: "archivo", archivo: "tema-b.mp3" }, volumen: "alta", efectos: false });
    // Y la pantalla lo muestra marcado.
    const pantalla = (await get("/editor/casa/estilo")).body;
    expect(pantalla).toMatch(/value="archivo:tema-b.mp3"[^>]*checked/);
    expect(pantalla).toMatch(/name="volumen" value="alta"[^>]*checked/);
  });

  it("sin música y volumen vacío (el del estilo)", async () => {
    await conMusica();
    await proyecto("casa", { takes: true });
    const csrf = await token();
    await post("/editor/casa/sonido", { _csrf: csrf, musica: "ninguna", volumen: "", efectos: "si" });
    expect((await manifestDe("casa")).sonido).toEqual({ musica: { modo: "ninguna" }, volumen: null, efectos: true });
  });

  it("rechaza lo que no está en la lista: otra música, un archivo que no existe, una ruta, otro volumen", async () => {
    await conMusica();
    await proyecto("casa", { takes: true });
    const csrf = await token();
    for (const musica of ["rara", "archivo:no-esta.mp3", "archivo:../secreto.mp3", "archivo:", "archivo:tema-a.wav/../x"]) {
      expect((await post("/editor/casa/sonido", { _csrf: csrf, musica, volumen: "", efectos: "si" })).status, musica).toBe(422);
    }
    expect((await post("/editor/casa/sonido", { _csrf: csrf, musica: "ninguna", volumen: "ultra", efectos: "si" })).status).toBe(422);
    expect((await post("/editor/casa/sonido", { _csrf: "x".repeat(64), musica: "ninguna", volumen: "", efectos: "si" })).status).toBe(403);
    expect((await manifestDe("casa")).sonido).toBeUndefined();
  });

  it("con el video ya terminado, cambiar el sonido rehace solo desde la pasada de sonido", async () => {
    const llamadas: string[][] = [];
    await conMusica({}, { editor: { runStep: async ({ args }) => (llamadas.push(args), 0), siguiente: async () => ({ accion: "fin", clave: "x" }) } });
    await proyecto("casa", { takes: true, final: true, pasadas: 5 });
    const csrf = await token();
    const res = await post("/editor/casa/sonido", { _csrf: csrf, musica: "ninguna", volumen: "", efectos: "si" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa/proceso");
    await Promise.all(pending);
    expect(llamadas).toEqual([["casa", "--pasada", "5"]]);
  });

  it("con el video sin editar, solo guarda y vuelve a la pantalla de estilo", async () => {
    await conMusica();
    await proyecto("casa", { takes: true });
    const csrf = await token();
    const res = await post("/editor/casa/sonido", { _csrf: csrf, musica: "sintetizada", volumen: "media", efectos: "si" });
    expect(res.headers.location).toBe("/editor/casa/estilo?guardado=1");
  });
});
