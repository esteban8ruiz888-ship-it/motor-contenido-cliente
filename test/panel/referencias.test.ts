import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseEstilo } from "../../src/edit/style.ts";
import type { RunTool } from "../../src/panel/referencias-estudio.ts";
import { createPanelServer, type PanelOptions } from "../../src/panel/server.ts";
import { createFakeEngine, type FakeEngine } from "../../src/runner/fake-engine.ts";
import { createRunner } from "../../src/runner/runner.ts";
import { tmpBrandDir } from "../learn/helpers.ts";
import { memDb } from "../runner/helpers.ts";

const NOW = new Date("2026-12-14T15:00:00Z");
const BOUNDARY = "----RefTestBoundary";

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
let refsRoot: string;
let brandDir: string;
let pending: Promise<unknown>[];
let engine: FakeEngine;
let llamadas: { herramienta: string; args: string[] }[];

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

const get = (path: string) => request("GET", path);

function post(path: string, fields: Record<string, string> | [string, string][]): Promise<Res> {
  const body = Buffer.from(new URLSearchParams(fields).toString());
  return request("POST", path, { body, headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(body.length), origin: `http://127.0.0.1:${port}` } });
}

async function token(): Promise<string> {
  const page = await get("/editor");
  const m = /name="_csrf" value="([0-9a-f]+)"/.exec(page.body);
  if (!m) throw new Error(`no csrf token (status ${page.status})`);
  return m[1]!;
}

const mp4 = (fill = 1): Buffer => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(64, fill)]);

function subir(files: { filename: string; data: Buffer }[], csrf: string | null): Promise<Res> {
  const parts: Buffer[] = [];
  for (const f of files) parts.push(Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="video"; filename="${f.filename}"\r\nContent-Type: video/mp4\r\n\r\n`), f.data, Buffer.from("\r\n"));
  parts.push(Buffer.from(`--${BOUNDARY}--\r\n`));
  const body = Buffer.concat(parts);
  return request("POST", `/editor/referencias/subir${csrf === null ? "" : `?csrf=${csrf}`}`, {
    body,
    headers: { "content-type": `multipart/form-data; boundary=${BOUNDARY}`, "content-length": String(body.length), origin: `http://127.0.0.1:${port}` },
  });
}

const FICHA = {
  nombre: "Casa cálida con palabras grandes",
  enUnaFrase: "Tomas rápidas de la casa con palabras enormes en minúsculas sobre la imagen.",
  lienzo: "Video de la casa a pantalla completa, sin fondos de color.",
  paleta: [
    { hex: "#FFFFFF", uso: "Texto principal" },
    { hex: "#F2F56A", uso: "Palabra destacada" },
    { hex: "#C8EE82", uso: "Cifras" },
  ],
  letra: { descripcion: "Redonda y gruesa, en minúsculas, letras muy juntas.", parecidaA: "Poppins", mayusculas: "minusculas" },
  formas: "Sin cajas ni fondos: el texto va directo sobre el video con sombra suave.",
  subtitulos: "Frases cortas de dos o tres palabras, blancas, chicas, en el tercio de abajo.",
  movimiento: { entran: "Suben suave desde abajo.", salen: "Un barrido las borra.", camara: "Empujes lentos hacia adelante.", entreTomas: "Barrido rápido con desenfoque." },
  ritmo: { resumen: "Rápido: una toma cada dos segundos.", graficoEnPantallaS: 1.8, capas: "Una sola cosa a la vez." },
  disposicion: { donde: "Palabras grandes arriba, subtítulos abajo.", tamanoTexto: "Las palabras grandes ocupan una octava parte del alto.", persona: "A pantalla completa al inicio, luego solo su voz." },
  movimientos: [
    { nombre: "Gancho apilado", comoEs: "Tres renglones de palabras grandes que se arman en un segundo." },
    { nombre: "Cifra gigante", comoEs: "El número ocupa media pantalla cuando se dice el precio." },
    { nombre: "Barrido entre espacios", comoEs: "Cada cambio de cuarto llega con un barrido lateral." },
  ],
  nuncaHace: ["No usa cajas de color", "Nunca deja una toma más de cuatro segundos"],
  grabar: {
    gancho: "Empieza caminando hacia la cámara y di lo más llamativo de la casa en la primera frase.",
    queDecir: ["Qué casa es y dónde queda", "Tres cosas que la hacen única", "El precio y cómo contactarte"],
    tomas: [
      { nombre: "Tú hablando en la entrada", encuadre: "Vertical, de la cintura hacia arriba", duracion: "20 a 30 segundos", consejo: "Mira al lente y habla sin pausas largas." },
      { nombre: "Fachada", encuadre: "Vertical, caminando hacia la puerta", duracion: "4 segundos", consejo: "Camina despacio y sin girar." },
      { nombre: "Sala", encuadre: "Vertical, paneo lento de izquierda a derecha", duracion: "4 segundos", consejo: "Prende todas las luces." },
    ],
    apoyo: ["Piscina desde la esquina", "Cocina con la luz prendida", "Vista desde el balcón"],
    consejos: ["Graba cada espacio dos veces", "Limpia el lente antes de empezar"],
  },
};

const PROPUESTO = {
  tipografia: { nombre: "Poppins", peso: 600, categoria: "sans" },
  letras: "minusculas",
  tamanoPx: 56,
  color: "#FFFFFF",
  sombra: { x: 0, y: 4, desenfoquePx: 24, color: "#000000", opacidad: 0.35 },
  contorno: null,
  caja: null,
  acento: { color: "#F2F56A" },
  palabrasPorSubtitulo: 3,
  zona: { arribaPx: 1240, abajoPx: 1340 },
  entrada: { tipo: "ninguna", duracionS: 0.08 },
  noCopiado: [],
  graficos: { gancho: null, cifra: null, acento: { principal: "#F2F56A", lujo: "#C8EE82" } },
};

/** The study kit and ffmpeg, faked: each command leaves the files the real one leaves. */
function herramientaFalsa(falla: string | null = null): RunTool {
  return async ({ herramienta, args, cwd }) => {
    llamadas.push({ herramienta, args });
    const cmd = herramienta === "kit" ? args[0]! : "ffmpeg";
    if (cmd === falla) return 1;
    if (cmd === "init") {
      for (const d of ["reference", "study/sheets", "study/frames"]) await mkdir(join(args[1]!, d), { recursive: true });
      await writeFile(join(args[1]!, "style.mjs"), "");
      await writeFile(join(args[1]!, "template.html"), "");
    } else if (cmd === "reference") {
      await writeFile(join(cwd, "reference", "study.mp4"), mp4(7));
      await writeFile(join(cwd, "reference", "info.json"), JSON.stringify({ source: args[1], from: 0, seconds: 42, width: 1080, height: 1920, fps: 30, shape: "vertical", total: 42 }));
    } else if (cmd === "cuts") {
      await writeFile(join(cwd, "study", "cuts.json"), JSON.stringify({ count: 21, per_minute: 30, average_shot: 1.91, shortest: 0.6, longest: 4.2, changes: [], shots: [] }));
    } else if (cmd === "sheet") {
      await writeFile(join(cwd, "study", "sheets", `hoja-${args.length}-01.jpg`), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    } else if (cmd === "colors") {
      await writeFile(join(cwd, "study", "colors.json"), JSON.stringify({ main: [{ hex: "#3B4A2E", share: 30, saturated: false }], accents: [{ hex: "#F2F56A", share: 0.5, saturated: true }] }));
    } else if (cmd === "ffmpeg") {
      await writeFile(join(cwd, args.at(-1)!), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9]));
    }
    return 0;
  };
}

async function start(opts: Partial<PanelOptions> = {}, ref: Partial<NonNullable<PanelOptions["referencias"]>> = {}): Promise<void> {
  pending = [];
  engine = createFakeEngine((req) => ({ text: JSON.stringify(req.prompt.includes("<ficha>") ? PROPUESTO : FICHA), turns: 1 }));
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
    runner: createRunner({ db, engine, now: () => NOW, timeZone: "America/Bogota" }),
    referencias: { root: refsRoot, runTool: herramientaFalsa(), tieneYtDlp: async () => false, fontRoots: ["brand/recursos/fuentes", "assets/fonts"], ...ref },
    ...opts,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
}

/** Uploads one reference and waits for its study to end. Returns its id. */
async function estudiar(): Promise<string> {
  const res = await subir([{ filename: "reel.mp4", data: mp4() }], await token());
  expect(res.status).toBe(303);
  const id = /^\/editor\/referencias\/([a-z0-9-]+)$/.exec(String(res.headers.location))?.[1];
  if (!id) throw new Error(`sin id: ${String(res.headers.location)}`);
  await Promise.all(pending);
  return id;
}

async function proyecto(id: string, nombre: string): Promise<string> {
  const dir = join(exportRoot, id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "proyecto.json"), JSON.stringify({ nombre }));
  return dir;
}

beforeEach(async () => {
  db = await memDb();
  root = await mkdtemp(join(tmpdir(), "panel-referencias-"));
  exportRoot = join(root, "edit");
  refsRoot = join(root, "referencias");
  brandDir = await tmpBrandDir();
  llamadas = [];
  await mkdir(exportRoot, { recursive: true });
});

afterEach(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await Promise.all(pending);
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe("Copiar estilo: navegación y pantalla «Nuevo»", () => {
  it("el editor ofrece «Copiar un estilo» y la lista vacía invita a subir el primero", async () => {
    await start();
    const editor = await get("/editor");
    expect(editor.body).toContain('href="/editor/referencias"');
    expect(editor.body).toContain("Copiar un estilo");
    const lista = await get("/editor/referencias");
    expect(lista.status).toBe(200);
    expect(lista.body).toContain('<a href="/editor" class="tab on" aria-current="page">');
    expect(lista.body).toContain('href="/editor/referencias/nuevo"');
    expect(lista.body).toMatch(/Todavía no has copiado/);
  });

  it("sin el programa para bajar videos no hay campo de enlace: se pide guardar el video y subirlo", async () => {
    await start();
    const nuevo = await get("/editor/referencias/nuevo");
    expect(nuevo.status).toBe(200);
    expect(nuevo.body).toContain('type="file"');
    expect(nuevo.body).not.toContain('name="enlace"');
    expect(nuevo.body).toMatch(/guarda el video y súbelo/i);
    expect((await post("/editor/referencias/enlace", { _csrf: await token(), enlace: "https://www.instagram.com/reel/abc/" })).status).toBe(409);
    expect(llamadas).toHaveLength(0);
  });

  it("con el programa instalado se puede pegar un enlace https; otra cosa se rechaza con palabras simples", async () => {
    await start({}, { tieneYtDlp: async () => true });
    expect((await get("/editor/referencias/nuevo")).body).toContain('name="enlace"');
    const csrf = await token();
    for (const malo of ["", "http://ejemplo.com/v", "file:///etc/passwd", "https://127.0.0.1/x", "https://localhost/x", "--exec=rm", "https://u:p@ejemplo.com/v"]) {
      const r = await post("/editor/referencias/enlace", { _csrf: csrf, enlace: malo });
      expect(r.status).toBe(422);
      expect(r.body).toMatch(/enlace/i);
    }
    expect(llamadas).toHaveLength(0);
    const ok = await post("/editor/referencias/enlace", { _csrf: csrf, enlace: "https://www.instagram.com/reel/abc/" });
    expect(ok.status).toBe(303);
    await Promise.all(pending);
    expect(llamadas.find((l) => l.args[0] === "reference")?.args[1]).toBe("https://www.instagram.com/reel/abc/");
  });
});

describe("Copiar estilo: subir la referencia", () => {
  it("rechaza lo que no es video, el envío sin token y no deja nada en disco", async () => {
    await start();
    const csrf = await token();
    expect((await subir([{ filename: "reel.mp4", data: mp4() }], null)).status).toBe(403);
    expect((await subir([{ filename: "reel.mp4", data: mp4() }], "malo")).status).toBe(403);
    const txt = await subir([{ filename: "nota.txt", data: Buffer.from("hola") }], csrf);
    expect(txt.status).toBe(400);
    const falso = await subir([{ filename: "reel.mp4", data: Buffer.from("esto no es un video") }], csrf);
    expect(falso.status).toBe(400);
    const vacio = await subir([], csrf);
    expect(vacio.status).toBe(400);
    expect(vacio.body).toMatch(/Elige un video/);
    expect(await readdir(refsRoot).catch(() => [])).toEqual([]);
    expect(llamadas).toHaveLength(0);
  });

  it("el nombre que manda el navegador nunca decide dónde se guarda, y los ids raros dan 404", async () => {
    await start();
    const res = await subir([{ filename: "../../../fuera.mp4", data: mp4() }], await token());
    expect(res.status).toBe(303);
    await Promise.all(pending);
    expect(await readdir(root)).not.toContain("fuera.mp4");
    const ids = await readdir(refsRoot);
    expect(ids).toHaveLength(1);
    expect(ids[0]).toMatch(/^ref-[a-z0-9-]+$/);
    for (const malo of ["..%2F..%2Fedit", "%2e%2e", ".oculto", "no-existe", "ref-x%00"]) {
      expect((await get(`/editor/referencias/${malo}`)).status).toBe(404);
      expect((await get(`/editor/referencias/${malo}/video`)).status).toBe(404);
    }
    expect((await get(`/editor/referencias/${ids[0]}/hoja/..%2F..%2Fref.json`)).status).toBe(404);
    expect((await get(`/editor/referencias/${ids[0]}/hoja/99`)).status).toBe(404);
  });

  it("supera el tamaño máximo: lo dice claro y no guarda nada", async () => {
    await start({ uploadLimits: { fileBytes: 50, totalBytes: 4096 } });
    const res = await subir([{ filename: "reel.mp4", data: mp4() }], await token());
    expect(res.status).toBe(413);
    expect(await readdir(refsRoot).catch(() => [])).toEqual([]);
  });

  it("estudia un video a la vez: el segundo espera con un mensaje claro", async () => {
    const sueltas: (() => Promise<unknown>)[] = [];
    await start({ runBackground: (fn) => void sueltas.push(fn) });
    const csrf = await token();
    const uno = await subir([{ filename: "a.mp4", data: mp4() }], csrf);
    expect(uno.status).toBe(303);
    const dos = await subir([{ filename: "b.mp4", data: mp4(2) }], csrf);
    expect(dos.status).toBe(409);
    expect(dos.body).toMatch(/Ya estoy estudiando otro video/);
    expect(await readdir(refsRoot)).toHaveLength(1);
    const estado = JSON.parse((await get(`${String(uno.headers.location)}/estado`)).body) as { estado: string };
    expect(estado.estado).toBe("estudiando");
    const avance = await get(String(uno.headers.location));
    expect(avance.body).toMatch(/Estoy estudiando/);
    // When it ends, the next one can start.
    await Promise.all(sueltas.map((f) => f()));
    expect((await subir([{ filename: "b.mp4", data: mp4(2) }], csrf)).status).toBe(303);
  });
});

describe("Copiar estilo: del video a la ficha y al estilo", () => {
  it("corre el estudio en orden, le muestra las hojas a Claude y deja ficha y estilo válidos", async () => {
    await start();
    const id = await estudiar();
    expect(llamadas.filter((l) => l.herramienta === "kit").map((l) => l.args[0])).toEqual(["init", "reference", "cuts", "sheet", "sheet", "colors"]);
    expect(engine.requests).toHaveLength(2);
    const ficha = engine.requests[0]!;
    expect(ficha.images?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(ficha.prompt).toContain("30");
    expect(ficha.prompt).toContain("#F2F56A");
    expect(ficha.prompt).toMatch(/Cómo grabar|grabar/i);
    expect(engine.requests[1]!.prompt).toContain("<ficha>");
    expect(engine.requests[1]!.prompt).toContain("Casa cálida con palabras grandes");

    const dir = join(refsRoot, id);
    const estilo = parseEstilo(JSON.parse(await readFile(join(dir, "estilo.json"), "utf8")), "estilo.json");
    expect(estilo.graficos.acento.principal).toBe("#F2F56A");
    expect(estilo.subtitulos.tipografia.archivo).toBe("Poppins-SemiBold.ttf");
    expect(await readFile(join(dir, "style-card.md"), "utf8")).toContain("#F2F56A");
    const estado = JSON.parse((await get(`/editor/referencias/${id}/estado`)).body) as { estado: string; pct: number };
    expect(estado).toMatchObject({ estado: "lista", pct: 100 });
  });

  it("la pantalla del resultado muestra la ficha en palabras simples, la vista previa, los botones y la guía", async () => {
    await start();
    await proyecto("casa", "Casa La Pradera");
    const id = await estudiar();
    const res = await get(`/editor/referencias/${id}`);
    expect(res.status).toBe(200);
    expect(res.headers["content-security-policy"]).toContain("media-src 'self'");
    const b = res.body;
    expect(b).toContain("Casa cálida con palabras grandes");
    for (const hex of ["#FFFFFF", "#F2F56A", "#C8EE82"]) expect(b).toContain(`background:${hex}`);
    expect(b).toContain("Gancho apilado");
    expect(b).toMatch(/30<\/b>\s*<span>cortes por minuto/);
    expect(b).toContain(`src="/editor/referencias/${id}/video"`);
    expect(b).toContain(`src="/editor/referencias/${id}/hoja/1"`);
    expect(b).toContain("rf-prev");
    expect(b).toContain("Usar este estilo en un video");
    expect(b).toContain('formaction="/editor/casa/estilo"');
    expect(b).toContain(`name="preset" value="ref:${id}"`);
    expect(b).toContain("Guárdalo en mis estilos");
    expect(b).toContain("Cómo grabar para que se vea así");
    expect(b).toContain("Fachada");
    expect(b).toContain("Piscina desde la esquina");
    expect(b).toMatch(/type="checkbox" name="hecho" value="t1"/);
    // Nothing technical reaches the person.
    expect(b).not.toMatch(/study\/|\.json|style-card|\/Users\/|out\/referencias|contact sheet|undefined|null</);
    const video = await get(`/editor/referencias/${id}/video`);
    expect(video.status).toBe(200);
    expect(video.headers["content-type"]).toBe("video/mp4");
    const hoja = await get(`/editor/referencias/${id}/hoja/1`);
    expect(hoja.status).toBe(200);
    expect(hoja.headers["content-type"]).toBe("image/jpeg");
    expect(b).toContain(`poster="/editor/referencias/${id}/cuadro"`);
    expect((await get(`/editor/referencias/${id}/cuadro`)).headers["content-type"]).toBe("image/jpeg");
    const lista = await get("/editor/referencias");
    expect(lista.body).toContain("Casa cálida con palabras grandes");
    expect(lista.body).toContain("Listo");
  });

  it("si el estudio falla lo cuenta sin tecnicismos y deja reintentar", async () => {
    await start({}, { runTool: herramientaFalsa("cuts") });
    const id = await estudiar();
    const estado = JSON.parse((await get(`/editor/referencias/${id}/estado`)).body) as { estado: string; error: string };
    expect(estado.estado).toBe("error");
    const page = await get(`/editor/referencias/${id}`);
    const aviso = /role="alert">(.*?)<\/div>/s.exec(page.body)?.[1] ?? "";
    expect(aviso).toMatch(/No pude leer ese video/);
    expect(aviso).not.toMatch(/ffmpeg|exit|code|Error|\.mjs|\.json|study/);
    expect(page.body).toContain(`action="/editor/referencias/${id}/estudiar"`);
    expect(engine.requests).toHaveLength(0);
    expect((await post(`/editor/referencias/${id}/estudiar`, { _csrf: await token() })).status).toBe(303);
  });

  it("si Claude no devuelve una ficha usable, queda en error y sin estilo", async () => {
    await start({ runner: createRunner({ db, engine: createFakeEngine(() => ({ text: "no puedo", turns: 1 })), now: () => NOW, timeZone: "America/Bogota" }) });
    const id = await estudiar();
    const estado = JSON.parse((await get(`/editor/referencias/${id}/estado`)).body) as { estado: string; error: string };
    expect(estado.estado).toBe("error");
    expect(estado.error).toMatch(/No pude escribir la ficha/);
    expect(await stat(join(refsRoot, id, "estilo.json")).catch(() => null)).toBeNull();
  });
});

describe("Copiar estilo: usar el estilo", () => {
  it("«Usar este estilo en un video» lo guarda como el estilo del proyecto, por el mismo camino que la pantalla de estilo", async () => {
    await start();
    const dir = await proyecto("casa", "Casa La Pradera");
    const id = await estudiar();
    const res = await post("/editor/casa/estilo", { _csrf: await token(), preset: `ref:${id}` });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/editor/casa/proceso");
    const guardado = await readFile(join(dir, "estilo-proyecto.json"), "utf8");
    expect(JSON.parse(guardado)).toEqual(JSON.parse(await readFile(join(refsRoot, id, "estilo.json"), "utf8")));
    parseEstilo(JSON.parse(guardado), "estilo-proyecto.json");
    const conHuella = (await readdir(dir)).filter((f) => /^estilo-proyecto-[0-9a-f]{8}\.json$/.test(f));
    expect(conHuella).toHaveLength(1);
    expect(await readFile(join(dir, conHuella[0]!), "utf8")).toBe(guardado);
  });

  it("un estilo de referencia que no existe o no terminó no se puede usar", async () => {
    await start();
    const dir = await proyecto("casa", "Casa La Pradera");
    const csrf = await token();
    for (const preset of ["ref:no-existe", "ref:../../edit/casa", "mio:no-existe", "mio:../actual"]) {
      expect((await post("/editor/casa/estilo", { _csrf: csrf, preset })).status).toBe(422);
    }
    expect(await stat(join(dir, "estilo-proyecto.json")).catch(() => null)).toBeNull();
  });

  it("«Guárdalo en mis estilos» lo deja como un estilo listo en la pantalla de estilo de cualquier video", async () => {
    await start();
    const dir = await proyecto("casa", "Casa La Pradera");
    const id = await estudiar();
    const csrf = await token();
    const antes = await get("/editor/casa/estilo");
    expect(antes.body).toContain("Inmobiliaria (como La Pradera)");
    expect(antes.body).not.toContain('value="mio:');
    expect(antes.body).toContain('href="/editor/referencias"');
    expect(antes.body).toMatch(/¿Viste un reel que te encanta\? Cópiale el estilo/);

    const res = await post(`/editor/referencias/${id}/guardar`, { _csrf: csrf });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(`/editor/referencias/${id}?guardado=1`);
    const slug = "casa-calida-con-palabras-grandes";
    parseEstilo(JSON.parse(await readFile(join(brandDir, "estilos", `${slug}.json`), "utf8")), "x");
    // Twice is the same style, not an error.
    expect((await post(`/editor/referencias/${id}/guardar`, { _csrf: csrf })).status).toBe(303);
    expect((await get(`/editor/referencias/${id}?guardado=1`)).body).toMatch(/Ya está en tus estilos/);

    const despues = await get("/editor/casa/estilo");
    expect(despues.body).toContain("Inmobiliaria (como La Pradera)");
    expect(despues.body).toContain(`name="preset" value="mio:${slug}"`);
    expect(despues.body).toContain("Casa cálida con palabras grandes");

    const usar = await post("/editor/casa/estilo", { _csrf: csrf, preset: `mio:${slug}` });
    expect(usar.status).toBe(303);
    expect(JSON.parse(await readFile(join(dir, "estilo-proyecto.json"), "utf8"))).toEqual(JSON.parse(await readFile(join(refsRoot, id, "estilo.json"), "utf8")));
  });

  it("la guía de grabación recuerda lo que la persona ya marcó, por referencia", async () => {
    await start();
    const id = await estudiar();
    const csrf = await token();
    const res = await post(`/editor/referencias/${id}/lista`, [["_csrf", csrf], ["hecho", "t1"], ["hecho", "a0"], ["hecho", "inventado"], ["hecho", "t99"]]);
    expect(res.status).toBe(303);
    const page = (await get(`/editor/referencias/${id}`)).body;
    expect(page).toMatch(/name="hecho" value="t1" checked/);
    expect(page).toMatch(/name="hecho" value="a0" checked/);
    expect(page).not.toMatch(/name="hecho" value="t0" checked/);
    expect(JSON.parse(await readFile(join(refsRoot, id, "ref.json"), "utf8")).hechos).toEqual(["t1", "a0"]);
    // Unticking everything is an empty form.
    await post(`/editor/referencias/${id}/lista`, { _csrf: csrf });
    expect((await get(`/editor/referencias/${id}`)).body).not.toMatch(/name="hecho" value="[a-z0-9]+" checked/);
  });
});
