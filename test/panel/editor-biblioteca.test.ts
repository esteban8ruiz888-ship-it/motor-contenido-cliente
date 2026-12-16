import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BIBLIOTECA_SUBTITULOS, FILTROS_SUBTITULOS, subtituloActual } from "../../src/edit/biblioteca-subtitulos.ts";
import { ESTILOS_BASE, estiloUsadoDe, pasadasAfectadas, writeEstiloUsado } from "../../src/edit/estilos.ts";
import { approve, markGenerated, markValidated, newState, writeState } from "../../src/edit/state.ts";
import { DEFAULT_ESTILO, parseEstilo } from "../../src/edit/style.ts";
import { PALETAS_UI } from "../../src/panel/editor.ts";
import { cqw, FUENTES_BIBLIOTECA, vistaSubtitulo } from "../../src/panel/editor-biblioteca.ts";
import { editorRevisarView, editorTomasView } from "../../src/panel/editor-views.ts";
import { createPanelServer } from "../../src/panel/server.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";

const NOW = new Date("2026-12-14T15:00:00Z");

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
let brandDir: string;
let llamadas: string[][];
let pending: Promise<unknown>[];
let paso = 0;

function request(method: string, path: string, body?: Buffer, headers: Record<string, string> = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers: { connection: "close", ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}
const get = (path: string) => request("GET", path);
function post(path: string, fields: Record<string, string>): Promise<Res> {
  const body = Buffer.from(new URLSearchParams(fields).toString());
  return request("POST", path, body, { "content-type": "application/x-www-form-urlencoded", "content-length": String(body.length), origin: `http://127.0.0.1:${port}` });
}
async function token(): Promise<string> {
  const m = /name="_csrf" value="([0-9a-f]+)"/.exec((await get("/editor")).body);
  if (!m) throw new Error("no csrf token");
  return m[1]!;
}
const mp4 = (): Buffer => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(64, 1)]);

async function proyecto(id: string, tomas: string[] = []): Promise<string> {
  const dir = join(exportRoot, id);
  await mkdir(join(dir, "tomas"), { recursive: true });
  await writeFile(join(dir, "proyecto.json"), JSON.stringify({ nombre: id, creado: NOW.toISOString() }));
  for (const t of tomas) await writeFile(join(dir, "tomas", t), mp4());
  if (tomas.length > 0) await writeFile(join(dir, "manifest.json"), JSON.stringify({ takes: tomas.map((t) => ({ path: join(dir, "tomas", t), sizeBytes: 76 })) }));
  return dir;
}
const guardado = async (id: string) => parseEstilo(JSON.parse(await readFile(join(exportRoot, id, "estilo-proyecto.json"), "utf8")));
const ELECCION = { animacion: "golpe-rebote", transicion: "zoom", paleta: "dorado", letra: "fuerte" };

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "biblioteca-"));
  exportRoot = join(root, "edit");
  db = await memDb();
  brandDir = await tmpBrandDir();
  llamadas = [];
  pending = [];
  server = createPanelServer({
    db,
    brandDir,
    outRoot: join(root, "out"),
    now: () => NOW,
    timeZone: "America/Bogota",
    exportRoot,
    runBackground: (fn) => {
      pending.push(fn().catch(() => undefined));
    },
    editor: { runStep: async ({ args }) => (llamadas.push(args), 0), siguiente: async () => ({ accion: "fin" as const, clave: `${++paso}` }) },
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe("pantalla de estilo: biblioteca de subtítulos", () => {
  it("lista los doce estilos con su nombre, su uso, su número y una vista previa animada", async () => {
    await proyecto("casa");
    const res = await get("/editor/casa/estilo");
    expect(res.status).toBe(200);
    expect(res.body).toMatch(/Biblioteca <em class="hl">de subtítulos\.<\/em>/);
    for (const [i, p] of BIBLIOTECA_SUBTITULOS.entries()) {
      expect(res.body).toContain(p.nombre);
      expect(res.body).toContain(p.uso);
      expect(res.body).toMatch(new RegExp(`<input type="radio" name="subtitulo" value="${p.id}">`));
      expect(res.body).toContain(`class="bib-pv bp-${p.id}"`);
      expect(res.body).toContain(`@keyframes bp-${p.id}-e0`);
      expect(res.body).toContain(`<span class="bib-n">${String(i + 1).padStart(2, "0")}</span>`);
    }
    expect(res.body.toLowerCase()).toContain("cocina integral");
    expect(res.body).toContain("isla");
  });
  it("trae los filtros Todos, Limpios, Con color, Con caja y Grandes, que funcionan sin JavaScript y no se envían", async () => {
    await proyecto("casa");
    const { body } = await get("/editor/casa/estilo");
    expect(body).toMatch(/<input type="radio" class="bib-fi" name="bib-f" id="bib-f-todos" form="bib-sin-enviar"[^>]* checked>/);
    expect(body).not.toContain('id="bib-sin-enviar"');
    expect(body).toMatch(/<label for="bib-f-todos">Todos<small>12<\/small><\/label>/);
    for (const f of FILTROS_SUBTITULOS) {
      const n = BIBLIOTECA_SUBTITULOS.filter((p) => (p.filtros as readonly string[]).includes(f.id)).length;
      expect(body).toContain(`<label for="bib-f-${f.id}">${f.nombre}<small>${n}</small></label>`);
      expect(body).toContain(`#bib-f-${f.id}:checked ~ .bib-grid .bib-card:not([data-f~="${f.id}"]) { display: none; }`);
    }
    expect(body).toMatch(/<label class="ed-opt bib-card" data-f="color caja"><input type="radio" name="subtitulo" value="pastilla-color">/);
    expect(body).not.toContain("<script");
  });
  it("sin tomas el fondo es un degradado; con tomas, la primera toma de la casa, puesta derecha si se grabó de lado", async () => {
    await proyecto("vacio");
    expect((await get("/editor/vacio/estilo")).body).not.toContain("<video");
    const dir = await proyecto("casa", ["toma-1-aaaa.mp4", "toma-2-bbbb.mp4", "toma-3-cccc.mp4"]);
    await writeFile(
      join(dir, "manifest.json"),
      JSON.stringify({ takes: [{ path: join(dir, "tomas", "toma-1-aaaa.mp4"), tipo: "hablando" }, { path: join(dir, "tomas", "toma-2-bbbb.mp4"), tipo: "apoyo", camaraDeLado: "si" }, { path: join(dir, "tomas", "toma-3-cccc.mp4"), tipo: "apoyo" }] }),
    );
    const res = await get("/editor/casa/estilo");
    expect(res.body.match(/<span class="bib-foto de-lado"><video src="\/editor\/casa\/toma\/toma-2-bbbb\.mp4#t=1" preload="metadata" muted/g)).toHaveLength(12);
    await writeFile(join(dir, "manifest.json"), JSON.stringify({ takes: [{ path: join(dir, "tomas", "toma-1-aaaa.mp4") }] }));
    expect((await get("/editor/casa/estilo")).body).toContain('<span class="bib-foto"><video src="/editor/casa/toma/toma-1-aaaa.mp4#t=1"');
    expect(String(res.headers["content-security-policy"])).toContain("media-src 'self'");
  });
  it("la vista previa sale de los números del estilo: letra, tamaño a escala, caja, contorno y palabra activa", () => {
    const caja = vistaSubtitulo(BIBLIOTECA_SUBTITULOS.find((p) => p.id === "caja-negra")!);
    expect(caja.css).toContain("background:rgba(0,0,0,0.82)");
    expect(cqw(1080 / 1.3)).toBe("100cqw");
    expect(caja.html).toContain(`font-size:${cqw(46)}`);
    const impacto = vistaSubtitulo(BIBLIOTECA_SUBTITULOS.find((p) => p.id === "mayusculas-impacto")!);
    expect(impacto.css).toContain(`-webkit-text-stroke:${cqw(6)} #000000`);
    expect(impacto.html).toContain("COCINA INTEGRAL");
    const amarillo = vistaSubtitulo(BIBLIOTECA_SUBTITULOS.find((p) => p.id === "resaltado-amarillo")!);
    expect(amarillo.html.match(/class="bib-w"/g)).toHaveLength(4);
    expect(amarillo.css).toMatch(/@keyframes bp-resaltado-amarillo-w0-1\{0%\{color:#FFFFFF\}[\d.]+%\{color:#FFE44D\}/);
    const doble = vistaSubtitulo(BIBLIOTECA_SUBTITULOS.find((p) => p.id === "doble-linea-clave")!);
    expect(doble.html).toMatch(/<span>cocina integral<\/span><span class="bib-l2"[^>]*>con isla<\/span>/);
    const centro = vistaSubtitulo(BIBLIOTECA_SUBTITULOS.find((p) => p.id === "grande-centro")!);
    // 950 px (the middle of its band) inside a window that starts at 700 px and is 923 px tall.
    expect(centro.css).toContain(".bp-grande-centro .bib-sub{top:27.08%}");
    const vistas = BIBLIOTECA_SUBTITULOS.map((p) => vistaSubtitulo(p));
    expect(new Set(vistas.map((v) => v.css.replace(/bp-[a-z-]+/g, "") + v.html.replace(/bp-[a-z-]+/g, ""))).size).toBe(12);
  });
  it("sirve las letras de la biblioteca para las vistas previas, y ninguna otra cosa", async () => {
    await proyecto("casa");
    const { body } = await get("/editor/casa/estilo");
    for (const a of FUENTES_BIBLIOTECA) {
      const url = `/editor/casa/fuente/${encodeURIComponent(a)}`;
      expect(body).toContain(`src:url(${url})`);
      // The brand folder of the test has no fonts: the ones that come with the tool (assets/fonts) are served, the rest are not found.
      const res = await get(url);
      expect([200, 404]).toContain(res.status);
      if (res.status === 200) expect(res.headers["content-type"]).toBe("font/ttf");
    }
    expect((await get("/editor/casa/fuente/Inter-Variable.ttf")).status).toBe(200);
    for (const malo of ["OFL.txt", "..%2F..%2Fpackage.json", "bricolage-grotesque.woff2", "nada.ttf"]) expect((await get(`/editor/casa/fuente/${malo}`)).status).toBe(404);
    expect((await get("/editor/nada/fuente/Inter-Variable.ttf")).status).toBe(404);
  });
});

describe("guardar unos subtítulos de la biblioteca", () => {
  it("los guarda en el estilo del proyecto, válido y con nombre por contenido, y quedan marcados al volver", async () => {
    await proyecto("casa");
    const csrf = await token();
    const res = await post("/editor/casa/estilo", { _csrf: csrf, ...ELECCION, subtitulo: "caja-negra" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa/proceso");
    const e = await guardado("casa");
    expect(subtituloActual(e)).toBe("caja-negra");
    expect(e.subtitulos.caja).toMatchObject({ color: "#000000", opacidad: 0.82 });
    expect(e.subtitulos.tipografia.familia).toBe("Inter");
    // The rest of the form still applies: the big words keep the chosen letter and the colours of the palette.
    expect(e.graficos.gancho.pesada.familia).toBe("Montserrat");
    expect(e.graficos.animacionTexto).toBe("golpe-rebote");
    expect(e.subtitulos.acento?.color).toBe(PALETAS_UI.find((p) => p.id === "dorado")!.principal);
    const nombres = (await readdir(join(exportRoot, "casa"))).filter((f) => /^estilo-proyecto-[0-9a-f]{8}\.json$/.test(f));
    expect(nombres).toHaveLength(1);
    const otra = await get("/editor/casa/estilo");
    expect(otra.body).toMatch(/name="subtitulo" value="caja-negra" checked>/);
    expect(otra.body.match(/name="subtitulo" value="[a-z-]+" checked/g)).toHaveLength(1);
    expect(otra.body).toMatch(/name="letra" value="fuerte" checked/);
  });
  it("cada uno de los doce se puede guardar", async () => {
    await proyecto("casa");
    const csrf = await token();
    for (const p of BIBLIOTECA_SUBTITULOS) {
      const res = await post("/editor/casa/estilo", { _csrf: csrf, ...ELECCION, subtitulo: p.id });
      expect(res.status, p.id).toBe(303);
      expect(subtituloActual(await guardado("casa"))).toBe(p.id);
    }
  });
  it("sin elegir ninguno, los subtítulos quedan como estaban", async () => {
    await proyecto("casa");
    const csrf = await token();
    await post("/editor/casa/estilo", { _csrf: csrf, ...ELECCION });
    const e = await guardado("casa");
    expect(e.subtitulos.modo).toBe("palabra");
    expect(subtituloActual(e)).toBeNull();
    expect((await get("/editor/casa/estilo")).body).not.toMatch(/name="subtitulo" value="[a-z-]+" checked/);
  });
  it("unos subtítulos que no existen se rechazan y no se escribe nada", async () => {
    await proyecto("casa");
    const csrf = await token();
    for (const malo of ["nada", "../caja-negra", "constructor"]) {
      const res = await post("/editor/casa/estilo", { _csrf: csrf, ...ELECCION, subtitulo: malo });
      expect(res.status, malo).toBe(422);
      expect(res.body).toContain("Esos subtítulos no existen");
    }
    await expect(stat(join(exportRoot, "casa", "estilo-proyecto.json"))).rejects.toThrow();
  });
  it("en un video ya aprobado, cambiar los subtítulos hace que Editar vuelva a la pasada 3", async () => {
    const dir = await proyecto("casa", ["toma-1-aaaa.mp4"]);
    let s = newState({ scriptId: "casa", toma: { archivo: "x.mp4", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true }, now: NOW });
    for (let n = 1; n <= 5; n += 1) {
      s = markGenerated(s, n, { now: NOW, archivos: [], huellaPlan: "h" });
      s = markValidated(s, n, { now: NOW, archivos: [], huellaPlan: "h", avisos: [] });
      s = approve(s, n, { now: NOW, huellaPlan: "h" });
    }
    await writeState(dir, s);
    // The video was edited with exactly what the form sends without subtitles from the library.
    const csrf = await token();
    await post("/editor/casa/estilo", { _csrf: csrf, ...ELECCION });
    const antes = await guardado("casa");
    await writeEstiloUsado(dir, estiloUsadoDe("antes", antes, NOW));
    await post("/editor/casa/estilo", { _csrf: csrf, ...ELECCION, subtitulo: "karaoke" });
    expect(pasadasAfectadas(antes, await guardado("casa"))).toEqual([3, 4, 5]);
    const res = await post("/editor/casa/editar", { _csrf: csrf });
    expect(res.status).toBe(303);
    await Promise.all(pending);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.slice(0, 3)).toEqual(["casa", "--pasada", "3"]);
  });
});

describe("estilos completos", () => {
  it("la pantalla ofrece los cuatro con un clic, numerados", async () => {
    await proyecto("casa");
    const { body } = await get("/editor/casa/estilo");
    expect(ESTILOS_BASE).toHaveLength(4);
    for (const b of ESTILOS_BASE) {
      expect(body).toContain(`<button type="submit" name="preset" value="${b.id}" formnovalidate class="ed-preset" aria-label="${b.nombre}. ${b.desc}">`);
      expect(body).toContain(b.desc);
    }
    expect(body).toContain("Lujo <em>dorado</em>");
    expect(body).toContain("<em>Inmobiliaria</em><small>como La Pradera</small>");
    expect(body).toContain("Minimal blanco y <em>negro</em>");
  });
  it("cada uno se guarda con un clic y queda marcado como «En uso», con sus subtítulos y su paleta marcados", async () => {
    await proyecto("casa");
    const csrf = await token();
    for (const b of ESTILOS_BASE) {
      const res = await post("/editor/casa/estilo", { _csrf: csrf, preset: b.id });
      expect(res.status, b.id).toBe(303);
      const { body } = await get("/editor/casa/estilo");
      expect(body).toMatch(new RegExp(`value="${b.id}" formnovalidate class="ed-preset on" `));
      expect(body.match(/class="bib-uso">En uso</g)).toHaveLength(1);
      expect(body.match(/name="subtitulo" value="[a-z-]+" checked/g)).toHaveLength(1);
      expect(body.match(/name="paleta" value="[a-z-]+" checked/g)).toHaveLength(1);
      expect(body.match(/name="letra" value="[a-z-]+" checked/g)).toHaveLength(1);
    }
  });
});

describe("colores: siempre se ve cuál está en uso", () => {
  it("si los colores del estilo no son una de las paletas, salen como «Los de ahora», marcados, y guardar los conserva", async () => {
    await proyecto("casa");
    const { body } = await get("/editor/casa/estilo");
    expect(DEFAULT_ESTILO.graficos.acento.principal).toBe("#F2A99C");
    expect(body).toMatch(/<input type="radio" name="paleta" value="actual" checked required>/);
    expect(body).toContain("Los de ahora");
    expect(body).toContain("background:#F2A99C");
    const csrf = await token();
    const res = await post("/editor/casa/estilo", { _csrf: csrf, ...ELECCION, paleta: "actual" });
    expect(res.status).toBe(303);
    const e = await guardado("casa");
    expect(e.graficos.acento).toEqual(DEFAULT_ESTILO.graficos.acento);
    expect(e.subtitulos.acento?.color).toBe("#F2A99C");
  });
  it("si es una de las paletas, esa sale marcada y no aparece «Los de ahora»", async () => {
    await proyecto("casa");
    const csrf = await token();
    await post("/editor/casa/estilo", { _csrf: csrf, ...ELECCION, paleta: "azul" });
    const { body } = await get("/editor/casa/estilo");
    expect(body).toMatch(/name="paleta" value="azul" checked/);
    expect(body).not.toContain("Los de ahora");
    expect(body.match(/name="paleta" value="[a-z-]+" checked/g)).toHaveLength(1);
  });
});

describe("retoques de otras pantallas", () => {
  it("la caja de nombres propios tiene 8 líneas", () => {
    const body = editorTomasView({ id: "casa", nombre: "Casa", csrf: "c", tomas: [], editando: false, nonce: "n" });
    expect(body).toMatch(/<textarea name="nombres" rows="8"[^>]*class="ed-nota ed-nombres"/);
    expect(body).toMatch(/textarea\.ed-nombres \{ min-height: 12\.5em; \}/);
  });
  it("en Revisar, «Usar este gancho» queda separado del título «Notas para el editor»", () => {
    const estado = { corriendo: false, listo: true, completo: true, tieneFinal: true, error: null, pct: 100, pasos: [] };
    const linea = { duracionS: 10, video: [], textos: [], voz: [], efectos: [], claves: [], datos: [] };
    const body = editorRevisarView({ id: "casa", nombre: "Casa", csrf: "c", estado, linea, notas: [], aprobadoEn: null, estilo: { animacion: "a", transicion: "t", letra: "l", colores: [] }, tomas: 1, apoyos: 0, ganchos: { textos: ["uno", "dos"], elegido: 1 }, nonce: "n" } as never);
    expect(body).toMatch(/<form method="post" action="\/editor\/casa\/gancho" class="ed-gancho"/);
    expect(body).toMatch(/\.ed-gancho \{ margin: 0 0 34px; \}/);
    expect(body.indexOf("Usar este gancho")).toBeLessThan(body.indexOf("Notas para el editor"));
  });
});

describe("mis estilos guardados", () => {
  it("salen como tarjetas numeradas después de los cuatro de fábrica, y se usan con un clic", async () => {
    await proyecto("casa");
    await mkdir(join(brandDir, "estilos"), { recursive: true });
    await writeFile(join(brandDir, "estilos", "casa-calida.json"), JSON.stringify(DEFAULT_ESTILO));
    await writeFile(join(brandDir, "estilos", "casa-calida.ficha.json"), JSON.stringify({ nombre: "Casa cálida", desc: "Copiado de un reel que te gustó", referencia: "ref-1" }));
    const { body } = await get("/editor/casa/estilo");
    expect(body).toContain("Mis estilos · 1");
    expect(body).toContain('<button type="submit" name="preset" value="mio:casa-calida" formnovalidate class="ed-preset" aria-label="Casa cálida. Copiado de un reel que te gustó">');
    expect(body).toMatch(/value="mio:casa-calida"[^>]*><span class="bib-arte"[^>]*><span class="bib-n">05<\/span>/);
    expect(body).toContain("Casa <em>cálida</em>");
    const res = await post("/editor/casa/estilo", { _csrf: await token(), preset: "mio:casa-calida" });
    expect(res.status).toBe(303);
    expect(await guardado("casa")).toEqual(DEFAULT_ESTILO);
  });
});
