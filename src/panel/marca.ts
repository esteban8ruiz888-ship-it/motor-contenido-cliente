import { randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
import type http from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  cargarCierreForm,
  cargarMarca,
  cargarNombres,
  cierreDeFormulario,
  FUENTES_MARCA,
  fuenteMarcaPorArchivo,
  guardarCierre,
  guardarLogo,
  guardarMarca,
  guardarNombres,
  leerLogo,
  LOGO_MAX_BYTES,
  nombresDeTexto,
  quitarLogo,
  type Marca,
} from "../brand/marca.ts";
import { loadEstilo, resolveFontFile } from "../edit/style.ts";
import type { EditorContext } from "./editor.ts";
import { marcaView } from "./marca-views.ts";
import { boundaryFromContentType, MultipartError, parseMultipart } from "./multipart.ts";

const FUENTES_DE_FABRICA = fileURLToPath(new URL("../../assets/fonts", import.meta.url));
const HEX = /^#[0-9a-fA-F]{6}$/;
/** What a logo upload may carry besides the picture itself (headers, the other fields). */
const HOLGURA_BYTES = 32 * 1024;

export type MarcaContext = Pick<EditorContext, "brandDir" | "csrf" | "fail" | "page" | "redirect" | "serveFile" | "safeEqual">;

/** The logo from a multipart body: the first file, at most `LOGO_MAX_BYTES`. Anything bigger stops the read. */
async function leerArchivo(req: http.IncomingMessage): Promise<Buffer | { error: string }> {
  const boundary = boundaryFromContentType(req.headers["content-type"]);
  if (!boundary) return { error: "El envío no es un formulario con archivos." };
  if (Number(req.headers["content-length"] ?? 0) > LOGO_MAX_BYTES + HOLGURA_BYTES) return { error: `Tu logo pesa mucho. Sube uno de hasta ${Math.round(LOGO_MAX_BYTES / 1024)} KB.` };
  const chunks: Buffer[] = [];
  let size = 0;
  let enArchivo = false;
  const source: AsyncIterable<Buffer> = { [Symbol.asyncIterator]: () => req.iterator({ destroyOnReturn: false }) };
  try {
    for await (const ev of parseMultipart(source, boundary)) {
      if (ev.type === "start") enArchivo = ev.filename !== null && ev.filename !== "" && chunks.length === 0;
      else if (ev.type === "data" && enArchivo) {
        size += ev.data.length;
        if (size > LOGO_MAX_BYTES) return { error: `Tu logo pesa mucho. Sube uno de hasta ${Math.round(LOGO_MAX_BYTES / 1024)} KB (un PNG con fondo transparente suele pesar mucho menos).` };
        chunks.push(Buffer.from(ev.data));
      }
    }
  } catch (err) {
    if (err instanceof MultipartError) return { error: err.message };
    throw err;
  }
  return Buffer.concat(chunks);
}

export function createMarcaRoutes(ctx: MarcaContext) {
  const { brandDir } = ctx;

  async function pagina(res: http.ServerResponse, d: { guardado: boolean; aviso: string | null }): Promise<void> {
    const marca = await cargarMarca(brandDir);
    const estilo = (await loadEstilo(join(brandDir, "estilo-video.json")).catch(() => null))?.estilo ?? null;
    const colores = marca !== null && marca.colores.length >= 2 ? marca.colores : estilo ? [estilo.graficos.acento.principal, estilo.graficos.acento.lujo] : ["#F2A99C", "#E8C77A"];
    const fuente = marca?.fuente?.archivo ?? estilo?.subtitulos.tipografia.archivo ?? null;
    const logo = await leerLogo(brandDir, marca);
    const nonce = randomBytes(16).toString("base64url");
    const html = marcaView({
      csrf: ctx.csrf,
      colores,
      fuente: fuente !== null && FUENTES_MARCA.some((f) => f.archivo === fuente) ? fuente : null,
      nombres: await cargarNombres(brandDir),
      cierre: await cargarCierreForm(brandDir),
      hayLogo: logo !== null,
      guardado: d.guardado,
      aviso: d.aviso,
      logoMaxKb: Math.round(LOGO_MAX_BYTES / 1024),
      nonce,
    });
    return ctx.page(res, 200, html, nonce);
  }

  async function get(req: http.IncomingMessage, res: http.ServerResponse, parts: string[]): Promise<void> {
    const q = new URL(req.url ?? "/", "http://127.0.0.1").searchParams;
    if (parts.length === 0) return pagina(res, { guardado: q.get("guardado") === "1", aviso: q.get("aviso") });
    if (parts.length === 1 && parts[0] === "logo") {
      const marca = await cargarMarca(brandDir);
      const logo = await leerLogo(brandDir, marca);
      if (marca?.logo == null || logo === null) return ctx.fail(404, "No encontrado.");
      return ctx.serveFile(req, res, join(brandDir, "recursos", marca.logo), logo.bytes.length, logo.tipo);
    }
    if (parts.length === 2 && parts[0] === "fuente") {
      // Only the letters of the list: nothing the URL says becomes a path.
      const nombre = parts[1] as string;
      if (!FUENTES_MARCA.some((f) => f.archivo === nombre)) return ctx.fail(404, "No encontrado.");
      const ruta = await resolveFontFile({ archivo: nombre, roots: [join(brandDir, "recursos", "fuentes"), FUENTES_DE_FABRICA] }).catch(() => null);
      if (ruta === null) return ctx.fail(404, "No encontrado.");
      res.setHeader("Cache-Control", "private, max-age=86400");
      return ctx.serveFile(req, res, ruta, (await stat(ruta)).size, "font/ttf");
    }
    return ctx.fail(404, "No encontrado.");
  }

  /** The look from the form: 2 to 4 colours, a letter from the list, and the logo already saved. */
  async function guardarLook(form: URLSearchParams): Promise<void> {
    const colores: string[] = [];
    for (const [k, opcional] of [["color1", false], ["color2", false], ["color3", true], ["color4", true]] as const) {
      if (opcional && form.get(`usar${k.slice(5)}`) !== "on") continue;
      const v = (form.get(k) ?? "").trim();
      if (!HEX.test(v)) return ctx.fail(422, "Elige los colores con el selector: cada uno tiene que ser un color completo.");
      colores.push(v.toUpperCase());
    }
    // An unchecked third colour with a fourth checked would shift the fourth into the third's place: keep each in its own role.
    if (form.get("usar3") !== "on" && form.get("usar4") === "on") return ctx.fail(422, "Para usar el color de la palabra que dices, activa también el color del texto.");
    const elegida = form.get("fuente") ?? "";
    const fuente = elegida === "" ? null : fuenteMarcaPorArchivo(elegida);
    if (elegida !== "" && fuente === null) return ctx.fail(422, "Esa letra no está en la lista. Elige una de las que se muestran.");
    const antes = await cargarMarca(brandDir);
    const marca: Marca = { version: 1, colores, fuente, logo: antes?.logo ?? null };
    await guardarMarca(brandDir, marca);
  }

  async function post(res: http.ServerResponse, parts: string[], form: URLSearchParams): Promise<void> {
    if (parts.length === 0) {
      await guardarLook(form);
      const aviso = await guardarNombres(brandDir, nombresDeTexto(form.get("nombres") ?? ""));
      await guardarCierre(
        brandDir,
        cierreDeFormulario({ activo: form.get("activo"), nombre: form.get("nombre"), telefono: form.get("telefono"), instagram: form.get("instagram"), lema: form.get("lema") }),
      );
      return ctx.redirect(res, `/marca?guardado=1${aviso === null ? "" : `&aviso=${encodeURIComponent(aviso)}`}`);
    }
    if (parts.length === 2 && parts[0] === "logo" && parts[1] === "quitar") {
      await quitarLogo(brandDir);
      const antes = await cargarMarca(brandDir);
      if (antes) await guardarMarca(brandDir, { ...antes, logo: null });
      return ctx.redirect(res, "/marca?guardado=1");
    }
    return ctx.fail(404, "No encontrado.");
  }

  async function subirLogo(req: http.IncomingMessage, res: http.ServerResponse, query: URLSearchParams): Promise<void> {
    // The body is a file, so the token travels in the query string; Origin and Host were already checked.
    if (!ctx.safeEqual(query.get("csrf") ?? "", ctx.csrf)) return ctx.fail(403, "Token inválido.");
    const leido = await leerArchivo(req);
    if (!Buffer.isBuffer(leido)) return ctx.fail(400, leido.error);
    const r = await guardarLogo(brandDir, leido);
    if (!r.ok) return ctx.fail(400, r.mensaje);
    const antes = await cargarMarca(brandDir);
    await guardarMarca(brandDir, { version: 1, colores: antes?.colores ?? [], fuente: antes?.fuente ?? null, logo: r.archivo });
    return ctx.redirect(res, "/marca?guardado=1");
  }

  return { get, post, subirLogo };
}
