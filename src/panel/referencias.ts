import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import type http from "node:http";
import { extname, join } from "node:path";
import { EstiloNombreError, EstiloYaExisteError, guardarEstilo, slugEstilo } from "../edit/estilos.ts";
import { parseEstilo, type EstiloVideo } from "../edit/style.ts";
import { SAFE_SCRIPT_ID } from "../publish/final-video.ts";
import type { Runner } from "../runner/runner.ts";
import type { EditorContext } from "./editor.ts";
import { anotarEstiloGuardado, misEstilosDir, REF_ID } from "./estilos-guardados.ts";
import { ESTILO_JSON, EstudioError, estudiarReferencia, FICHA_JSON, FichaSchema, hojasDe, leerMedidas, PASOS_ESTUDIO, type Ficha, type Medidas, type RunTool } from "./referencias-estudio.ts";
import { referenciaAvanceView, referenciaNuevoView, referenciaResultadoView, referenciasListView } from "./referencias-views.ts";
import { receiveTakes, UploadError, type UploadLimits } from "./takes-upload.ts";

/** A reference reel is short: one video of up to 1 GB is plenty (the panel's own limits apply when they are lower). */
const MAX_REFERENCIA_BYTES = 1024 ** 3;
const REF_JSON = "ref.json";
const MAX_ENLACE = 400;

export interface RefArchivo {
  id: string;
  creado: string;
  origen: "archivo" | "enlace";
  /** The uploaded file (a name inside `original/`) or the https link. */
  fuente: string;
  estado: "estudiando" | "lista" | "error";
  paso: string | null;
  error: string | null;
  nombre: string | null;
  /** Items of the recording guide the person ticked. */
  hechos: string[];
  /** The name it was saved under in «mis estilos», once it was. */
  guardadoComo: string | null;
}

export interface EstadoReferencia {
  estado: "estudiando" | "lista" | "error";
  error: string | null;
  pct: number;
  pasos: { id: string; nombre: string; detalle: string; estado: "hecho" | "haciendo" | "pendiente" }[];
}

export interface ReferenciasContext extends Pick<EditorContext, "exportRoot" | "brandDir" | "csrf" | "limits" | "now" | "fail" | "page" | "json" | "redirect" | "serveFile" | "safeEqual"> {
  refsRoot: string;
  runTool: RunTool;
  tieneYtDlp: () => Promise<boolean>;
  fontRoots: string[];
  /** Who writes the card (Claude, through the panel's runner). Without it the study cannot start. */
  runner: Runner | undefined;
  runBackground: (start: () => Promise<unknown>) => void;
}

const obj = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const txt = (x: unknown): string => (typeof x === "string" ? x : "");

async function leerJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

async function existe(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isFile() ?? false;
}

/** The link the person pasted, or the plain-words reason it cannot be used. Only public https pages. */
export function leerEnlace(raw: string): { ok: true; url: string } | { ok: false; message: string } {
  const malo = { ok: false as const, message: "Ese enlace no sirve. Copia el enlace del video desde Instagram, TikTok o YouTube (empieza con https://) y pégalo completo." };
  const s = raw.trim();
  if (s === "" || s.length > MAX_ENLACE || /\s/.test(s)) return malo;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return malo;
  }
  if (u.protocol !== "https:" || u.username !== "" || u.password !== "" || u.port !== "") return malo;
  const host = u.hostname.toLowerCase();
  // A name on the internet, never this computer or the home network.
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || /^[0-9.]+$/.test(host) || /\.(local|localhost|internal|lan|home)$/.test(host)) return malo;
  return { ok: true, url: u.toString() };
}

/** The items of the recording guide, each with a stable id the checklist stores. */
export function itemsDeGuia(f: Ficha): { tomas: { id: string; nombre: string; encuadre: string; duracion: string; consejo: string }[]; apoyo: { id: string; texto: string }[] } {
  return {
    tomas: f.grabar.tomas.map((t, i) => ({ id: `t${i}`, ...t })),
    apoyo: f.grabar.apoyo.map((texto, i) => ({ id: `a${i}`, texto })),
  };
}

const TIPOS_VIDEO: Record<string, string> = { ".mp4": "video/mp4", ".m4v": "video/mp4" };

export function createReferenciasRoutes(ctx: ReferenciasContext) {
  const { refsRoot } = ctx;
  /** The reference being studied right now. One at a time in the whole panel. */
  let activa: string | null = null;
  let ytDlp: boolean | null = null;

  async function hayYtDlp(): Promise<boolean> {
    ytDlp ??= await ctx.tieneYtDlp().catch(() => false);
    return ytDlp;
  }

  const limites = (): UploadLimits => ({ fileBytes: Math.min(ctx.limits.fileBytes, MAX_REFERENCIA_BYTES), totalBytes: Math.min(ctx.limits.totalBytes, MAX_REFERENCIA_BYTES + 1024 ** 2) });

  async function leerRef(dir: string): Promise<RefArchivo | null> {
    const r = obj(await leerJson(join(dir, REF_JSON)));
    if (!REF_ID.test(txt(r.id))) return null;
    const estado = r.estado === "lista" || r.estado === "error" ? r.estado : "estudiando";
    return {
      id: txt(r.id),
      creado: txt(r.creado),
      origen: r.origen === "enlace" ? "enlace" : "archivo",
      fuente: txt(r.fuente),
      estado,
      paso: typeof r.paso === "string" ? r.paso : null,
      error: typeof r.error === "string" ? r.error : null,
      nombre: typeof r.nombre === "string" && r.nombre !== "" ? r.nombre : null,
      hechos: Array.isArray(r.hechos) ? r.hechos.filter((h): h is string => typeof h === "string") : [],
      guardadoComo: typeof r.guardadoComo === "string" && r.guardadoComo !== "" ? r.guardadoComo : null,
    };
  }

  async function escribirRef(dir: string, ref: RefArchivo): Promise<void> {
    const ruta = join(dir, REF_JSON);
    const tmp = `${ruta}.${randomBytes(4).toString("hex")}.tmp`;
    await writeFile(tmp, `${JSON.stringify(ref, null, 2)}\n`);
    await rename(tmp, ruta);
  }

  /** The folder and record of one reference. The id comes from the URL, so it must be a generated id before it touches the disk. */
  async function refDe(id: string): Promise<{ dir: string; ref: RefArchivo }> {
    if (!REF_ID.test(id)) ctx.fail(404, "No encontrado.");
    const dir = join(refsRoot, id);
    const ref = await leerRef(dir);
    if (ref === null || ref.id !== id) ctx.fail(404, "No encontrado.");
    return { dir, ref };
  }

  function estadoDe(ref: RefArchivo): EstadoReferencia {
    const corriendo = activa === ref.id;
    // «estudiando» on disk with nothing running: the panel was closed half way.
    const estado = ref.estado === "estudiando" && !corriendo ? "error" : ref.estado;
    const error = estado !== "error" ? null : (ref.estado === "error" ? ref.error : null) ?? "El estudio de este video se interrumpió. Dale a «Intentar otra vez».";
    const actual = PASOS_ESTUDIO.findIndex((p) => p.id === ref.paso);
    const pasos = PASOS_ESTUDIO.map((p, i) => ({
      ...p,
      estado: estado === "lista" || (actual !== -1 && i < actual) ? ("hecho" as const) : corriendo && i === Math.max(0, actual) ? ("haciendo" as const) : ("pendiente" as const),
    }));
    const hechos = pasos.filter((p) => p.estado === "hecho").length;
    return { estado, error, pct: Math.round((hechos / PASOS_ESTUDIO.length) * 100), pasos };
  }

  async function fichaDe(dir: string): Promise<Ficha | null> {
    const p = FichaSchema.safeParse(await leerJson(join(dir, FICHA_JSON)));
    return p.success ? p.data : null;
  }

  async function estiloDe(dir: string): Promise<EstiloVideo | null> {
    try {
      return parseEstilo(JSON.parse(await readFile(join(dir, ESTILO_JSON), "utf8")), ESTILO_JSON);
    } catch {
      return null;
    }
  }

  /** Every reference, newest first. */
  async function todas(): Promise<RefArchivo[]> {
    const out: RefArchivo[] = [];
    for (const id of await readdir(refsRoot).catch(() => [] as string[])) {
      if (!REF_ID.test(id)) continue;
      const ref = await leerRef(join(refsRoot, id));
      if (ref !== null && ref.id === id) out.push(ref);
    }
    return out.sort((a, b) => (a.creado < b.creado ? 1 : a.creado > b.creado ? -1 : a.id < b.id ? 1 : -1));
  }

  /** The videos of the editor, to offer «Usar este estilo en un video». */
  async function proyectos(): Promise<{ id: string; nombre: string }[]> {
    const out: { id: string; nombre: string }[] = [];
    for (const id of (await readdir(ctx.exportRoot).catch(() => [] as string[])).sort()) {
      if (!SAFE_SCRIPT_ID.test(id) || id.startsWith(".") || id.startsWith("_")) continue;
      const dir = join(ctx.exportRoot, id);
      if (!(await stat(dir).catch(() => null))?.isDirectory()) continue;
      const p = obj(await leerJson(join(dir, "proyecto.json")));
      if (Object.keys(p).length === 0 && !(await existe(join(dir, "manifest.json"))) && !(await existe(join(dir, "estado.json")))) continue;
      out.push({ id, nombre: txt(p.nombre).trim() || id });
    }
    return out;
  }

  /** Starts the study in the background. False when another one is running. */
  function lanzar(dir: string, ref: RefArchivo): boolean {
    if (activa !== null) return false;
    const runner = ctx.runner;
    if (!runner) return false;
    activa = ref.id;
    const fuente = ref.origen === "enlace" ? ref.fuente : join(dir, "original", ref.fuente);
    const trabajo = async (): Promise<void> => {
      let actual = ref;
      const guardar = async (cambio: Partial<RefArchivo>): Promise<void> => {
        // The checklist and the saved name may change while the study runs: read what is on disk first.
        actual = { ...((await leerRef(dir)) ?? actual), ...cambio };
        await escribirRef(dir, actual);
      };
      try {
        const r = await estudiarReferencia(
          { runTool: ctx.runTool, runner, fontRoots: ctx.fontRoots, now: ctx.now },
          { dir, fuente, esEnlace: ref.origen === "enlace", paso: (id) => guardar({ paso: id }) },
        );
        await guardar({ estado: "lista", paso: null, error: null, nombre: r.ficha.nombre });
      } catch (err) {
        const mensaje = err instanceof EstudioError ? err.message : "No pude terminar de estudiar este video. Dale a «Intentar otra vez».";
        await guardar({ estado: "error", error: mensaje }).catch(() => undefined);
      } finally {
        activa = null;
      }
    };
    try {
      ctx.runBackground(trabajo);
    } catch (err) {
      activa = null;
      throw err;
    }
    return true;
  }

  const OCUPADO = "Ya estoy estudiando otro video. Espera a que termine (tarda unos minutos) y sube este después: estudio uno a la vez.";

  function exigirLibre(): void {
    if (!ctx.runner) ctx.fail(409, "El panel se abrió sin la parte que estudia los videos. Ciérralo y vuelve a abrirlo como siempre para usar esta pantalla.");
    if (activa !== null) ctx.fail(409, OCUPADO);
  }

  function nuevaRef(origen: "archivo" | "enlace", fuente: string): RefArchivo {
    const dia = ctx.now().toISOString().slice(0, 10).replace(/-/g, "");
    return { id: `ref-${dia}-${randomBytes(4).toString("hex")}`, creado: ctx.now().toISOString(), origen, fuente, estado: "estudiando", paso: "preparar", error: null, nombre: null, hechos: [], guardadoComo: null };
  }

  async function subir(req: http.IncomingMessage, res: http.ServerResponse, query: URLSearchParams): Promise<void> {
    // The body is streamed, so the token travels in the query string; Origin and Host were already checked.
    if (!ctx.safeEqual(query.get("csrf") ?? "", ctx.csrf)) ctx.fail(403, "Token inválido.");
    exigirLibre();
    const ref = nuevaRef("archivo", "");
    const dir = join(refsRoot, ref.id);
    let guardadas: string[];
    try {
      guardadas = await receiveTakes(req, join(dir, "original"), limites());
    } catch (err) {
      await rm(dir, { recursive: true, force: true });
      if (err instanceof UploadError) ctx.fail(err.status, err.message.replace(/No se guardó ninguna toma( de este envío)?\./, "No se guardó nada.").replace(/ \(cabecera ftyp ausente\)/, ""));
      throw err;
    }
    const [primera, ...resto] = guardadas;
    if (primera === undefined) {
      await rm(dir, { recursive: true, force: true });
      ctx.fail(400, "Elige un video para estudiar: el reel que te gusta, en MP4 o MOV.");
    }
    // One reference at a time: anything else that came in the same form is dropped.
    for (const otra of resto) await rm(join(dir, "original", otra), { force: true });
    ref.fuente = primera;
    await escribirRef(dir, ref);
    if (!lanzar(dir, ref)) {
      await rm(dir, { recursive: true, force: true });
      ctx.fail(409, OCUPADO);
    }
    return ctx.redirect(res, `/editor/referencias/${ref.id}`);
  }

  async function porEnlace(res: http.ServerResponse, form: URLSearchParams): Promise<void> {
    if (!(await hayYtDlp())) ctx.fail(409, "En este equipo no puedo bajar videos desde un enlace. Guarda el video en tu equipo y súbelo aquí.");
    const e = leerEnlace(form.get("enlace") ?? "");
    if (!e.ok) ctx.fail(422, e.message);
    exigirLibre();
    const ref = nuevaRef("enlace", e.url);
    const dir = join(refsRoot, ref.id);
    await mkdir(dir, { recursive: true });
    await escribirRef(dir, ref);
    if (!lanzar(dir, ref)) {
      await rm(dir, { recursive: true, force: true });
      ctx.fail(409, OCUPADO);
    }
    return ctx.redirect(res, `/editor/referencias/${ref.id}`);
  }

  async function reintentar(res: http.ServerResponse, id: string): Promise<void> {
    const { dir, ref } = await refDe(id);
    if (activa === id) return ctx.redirect(res, `/editor/referencias/${id}`);
    exigirLibre();
    const nueva: RefArchivo = { ...ref, estado: "estudiando", paso: "preparar", error: null };
    await escribirRef(dir, nueva);
    if (!lanzar(dir, nueva)) ctx.fail(409, OCUPADO);
    return ctx.redirect(res, `/editor/referencias/${id}`);
  }

  async function guardarEnMisEstilos(res: http.ServerResponse, id: string): Promise<void> {
    const { dir, ref } = await refDe(id);
    const ficha = await fichaDe(dir);
    if (ref.estado !== "lista" || ficha === null || (await estiloDe(dir)) === null) ctx.fail(409, "Este estilo todavía no está listo. Espera a que termine el estudio.");
    let base: string;
    try {
      base = slugEstilo(ficha.nombre);
    } catch (err) {
      if (!(err instanceof EstiloNombreError)) throw err;
      base = `estilo-${id.replace(/^ref-/, "")}`.slice(0, 40);
    }
    const destino = misEstilosDir(ctx.brandDir);
    let slug: string | null = null;
    // Another style already has this name: this one gets a number after it. The same style saved twice keeps its name.
    for (const candidato of [base, ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${base.slice(0, 37)}-${n}`)]) {
      try {
        await guardarEstilo({ nombre: candidato, desde: join(dir, ESTILO_JSON), dir: destino, now: ctx.now(), reemplazar: false });
        slug = candidato;
        break;
      } catch (err) {
        if (err instanceof EstiloYaExisteError) continue;
        ctx.fail(409, "No pude guardar este estilo. Inténtalo otra vez.");
      }
    }
    if (slug === null) ctx.fail(409, "Ya tienes varios estilos con ese mismo nombre. Borra alguno o estudia el video otra vez.");
    await anotarEstiloGuardado(ctx.brandDir, slug, { nombre: ficha.nombre, desc: ficha.enUnaFrase, referencia: id });
    await escribirRef(dir, { ...((await leerRef(dir)) ?? ref), guardadoComo: slug });
    return ctx.redirect(res, `/editor/referencias/${id}?guardado=1`);
  }

  async function guardarLista(res: http.ServerResponse, id: string, form: URLSearchParams): Promise<void> {
    const { dir, ref } = await refDe(id);
    const ficha = await fichaDe(dir);
    if (ficha === null) ctx.fail(409, "La guía de este video todavía no está lista.");
    const guia = itemsDeGuia(ficha);
    const validos = new Set([...guia.tomas.map((t) => t.id), ...guia.apoyo.map((a) => a.id)]);
    const hechos = [...new Set(form.getAll("hecho"))].filter((h) => validos.has(h));
    await escribirRef(dir, { ...((await leerRef(dir)) ?? ref), hechos });
    return ctx.redirect(res, `/editor/referencias/${id}#guia`);
  }

  async function videoDe(dir: string, ref: RefArchivo): Promise<{ path: string; size: number; tipo: string } | null> {
    // The person's own file when the browser can play it (it has sound); else the copy the study made.
    const candidatos: string[] = [];
    if (ref.origen === "archivo" && ref.fuente !== "" && TIPOS_VIDEO[extname(ref.fuente).toLowerCase()] !== undefined) {
      const nombres = await readdir(join(dir, "original")).catch(() => [] as string[]);
      if (nombres.includes(ref.fuente)) candidatos.push(join(dir, "original", ref.fuente));
    }
    candidatos.push(join(dir, "reference", "study.mp4"));
    for (const path of candidatos) {
      const st = await stat(path).catch(() => null);
      if (st?.isFile() && st.size > 0) return { path, size: st.size, tipo: "video/mp4" };
    }
    return null;
  }

  async function pagina(res: http.ServerResponse, id: string, guardado: boolean): Promise<void> {
    const { dir, ref } = await refDe(id);
    const nonce = randomBytes(16).toString("base64url");
    const estado = estadoDe(ref);
    const ficha = estado.estado === "lista" ? await fichaDe(dir) : null;
    const estilo = ficha === null ? null : await estiloDe(dir);
    const medidas: Medidas | null = ficha === null ? null : await leerMedidas(dir);
    if (ficha === null || estilo === null || medidas === null) {
      const e: EstadoReferencia = estado.estado === "lista" ? { ...estado, estado: "error", error: "Los archivos de este estudio están incompletos. Dale a «Intentar otra vez»." } : estado;
      return ctx.page(res, 200, referenciaAvanceView({ id, csrf: ctx.csrf, estado: e, ocupado: activa !== null && activa !== id, nonce }), nonce, false, true);
    }
    const hojas = await hojasDe(dir);
    return ctx.page(
      res,
      200,
      referenciaResultadoView({
        id,
        csrf: ctx.csrf,
        ficha,
        estilo,
        medidas,
        hojas: hojas.completas.length,
        hayVideo: (await videoDe(dir, ref)) !== null,
        proyectos: await proyectos(),
        guia: itemsDeGuia(ficha),
        hechos: ref.hechos,
        enMisEstilos: ref.guardadoComo !== null && (await existe(join(misEstilosDir(ctx.brandDir), `${ref.guardadoComo}.json`))),
        guardado,
        nonce,
      }),
      nonce,
      true,
      true,
    );
  }

  async function get(req: http.IncomingMessage, res: http.ServerResponse, parts: string[]): Promise<void> {
    const [id, sub, extra] = parts;
    if (id === undefined) {
      const refs = await todas();
      const items = [];
      for (const r of refs) {
        const estado = estadoDe(r).estado;
        const colores = estado === "lista" ? ((await fichaDe(join(refsRoot, r.id)))?.paleta.map((p) => p.hex) ?? []) : [];
        items.push({ id: r.id, nombre: r.nombre, creado: r.creado, estado, colores });
      }
      return ctx.page(res, 200, referenciasListView({ referencias: items, ocupado: activa !== null }));
    }
    if (id === "nuevo" && parts.length === 1) {
      const nonce = randomBytes(16).toString("base64url");
      return ctx.page(res, 200, referenciaNuevoView({ csrf: ctx.csrf, enlace: await hayYtDlp(), ocupado: activa !== null, maxBytes: limites().fileBytes, nonce }), nonce);
    }
    if (parts.length === 1) return pagina(res, id, new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("guardado") === "1");
    if (parts.length === 2 && sub === "estado") return ctx.json(res, 200, estadoDe((await refDe(id)).ref));
    if (parts.length === 2 && sub === "video") {
      const { dir, ref } = await refDe(id);
      const v = await videoDe(dir, ref);
      if (v === null) ctx.fail(404, "No encontrado.");
      return ctx.serveFile(req, res, v.path, v.size, v.tipo);
    }
    if (parts.length === 2 && sub === "cuadro") {
      // The still the player shows before it plays: a fixed file of the study, never a name from the URL.
      const { dir } = await refDe(id);
      const path = join(dir, "study", "frames", "vista-1.jpg");
      const st = await stat(path).catch(() => null);
      if (!st?.isFile()) ctx.fail(404, "No encontrado.");
      return ctx.serveFile(req, res, path, st.size, "image/jpeg");
    }
    if (parts.length === 3 && sub === "hoja" && extra !== undefined) {
      const { dir } = await refDe(id);
      // Only a position in the listing: nothing the URL sends becomes a file name.
      const n = /^[1-9]\d{0,2}$/.test(extra) ? Number(extra) : 0;
      const nombre = (await hojasDe(dir)).completas[n - 1];
      if (nombre === undefined) ctx.fail(404, "No encontrado.");
      const path = join(dir, "study", "sheets", nombre);
      const st = await stat(path).catch(() => null);
      if (!st?.isFile()) ctx.fail(404, "No encontrado.");
      return ctx.serveFile(req, res, path, st.size, "image/jpeg");
    }
    return ctx.fail(404, "No encontrado.");
  }

  async function post(res: http.ServerResponse, parts: string[], form: URLSearchParams): Promise<void> {
    const [id, accion] = parts;
    if (parts.length === 1 && id === "enlace") return porEnlace(res, form);
    if (id !== undefined && parts.length === 2) {
      if (accion === "estudiar") return reintentar(res, id);
      if (accion === "guardar") return guardarEnMisEstilos(res, id);
      if (accion === "lista") return guardarLista(res, id, form);
    }
    return ctx.fail(404, "No encontrado.");
  }

  return { get, post, subir };
}

export type ReferenciasRoutes = ReturnType<typeof createReferenciasRoutes>;
