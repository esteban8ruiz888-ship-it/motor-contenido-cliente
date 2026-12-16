import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cargarEstiloBase, ESTILOS_BASE, resolverEstilo } from "../../src/edit/estilos.ts";
import { parseEstilo } from "../../src/edit/style.ts";
import { buildSubtitleEvents } from "../../src/edit/subtitles.ts";

describe("estilos base: «Inmobiliaria (como La Pradera)»", () => {
  const info = ESTILOS_BASE.find((e) => e.id === "inmobiliaria-claro")!;
  const estilo = parseEstilo(JSON.parse(readFileSync(info.ruta, "utf8")), info.ruta);

  it("está en la lista de estilos que trae la herramienta, con su nombre para la pantalla", () => {
    expect(info.nombre).toBe("Inmobiliaria (como La Pradera)");
    expect(existsSync(info.ruta)).toBe(true);
    expect(info.ruta.replace(/\\/g, "/")).toMatch(/src\/edit\/estilos-base\/inmobiliaria-claro\.json$/);
  });
  it("es un estilo válido que reproduce el reel aprobado: Poppins SemiBold, minúsculas y los colores del reel", () => {
    expect(estilo.subtitulos.tipografia).toMatchObject({ familia: "Poppins", archivo: "Poppins-SemiBold.ttf", peso: 600, tamanoPx: 50, letras: "minusculas" });
    expect(estilo.graficos.gancho.pesada).toMatchObject({ familia: "Poppins", archivo: "Poppins-SemiBold.ttf", peso: 600 });
    expect(estilo.graficos.gancho.letras).toBe("minusculas");
    expect(estilo.graficos.acento.principal.toUpperCase()).toBe("#F2F56A");
    expect(estilo.graficos.acento.lujo.toUpperCase()).toBe("#C8EE82");
    expect(estilo.graficos.texto.toUpperCase()).toBe("#FFFFFF");
    expect(estilo.subtitulos.color.toUpperCase()).toBe("#FFFFFF");
  });
  it("los subtítulos son chicos y blancos y empiezan cerca de y = 1268 px", () => {
    const z = estilo.subtitulos.zona;
    expect(z.arribaPx).toBeLessThanOrEqual(1268);
    expect(z.abajoPx).toBeGreaterThan(1268);
    expect(z.arribaPx).toBeGreaterThan(1200);
  });
  it("transición de barrido, animación suave desde abajo, apoyo activo y la sombra suave del reel (sin contorno)", () => {
    expect(estilo.transiciones.tipo).toBe("barrido");
    expect(estilo.graficos.animacionTexto).toBe("suave-abajo");
    expect(estilo.apoyo.activo).toBe(true);
    expect(estilo.graficos.contraste).toBe("suave");
    expect(estilo.graficos.sombra).toMatchObject({ x: 0, y: 6, desenfoquePx: 30, opacidad: 0.28 });
  });
  it("los subtítulos salen en frases de 2 o 3 palabras, no de a una", () => {
    expect(estilo.subtitulos.modo).toBe("frase");
    const t = "nivel encontramos sala comedor cocina integral abierta con electrodomésticos empotrados".split(" ");
    const words = t.map((texto, i) => ({ i, texto, inicio: i * 0.3, fin: i * 0.3 + 0.25 }));
    const { eventos } = buildSubtitleEvents(words, 4, estilo);
    expect(eventos.map((e) => e.palabras.length)).toEqual([3, 3, 3, 1]);
    expect(eventos[0]!.texto).toBe("nivel encontramos sala");
  });
  it("todas las letras que usa existen en brand/recursos/fuentes (no hay que bajar nada)", () => {
    const g = estilo.graficos;
    const archivos = [estilo.subtitulos.tipografia.archivo, g.gancho.pesada.archivo, g.gancho.chica.archivo, g.cifra.pesada.archivo];
    for (const a of archivos) expect(existsSync(join("brand/recursos/fuentes", a)), a).toBe(true);
  });
  it("cargarEstiloBase devuelve el mismo estilo y rechaza un nombre que no existe", async () => {
    expect((await cargarEstiloBase("inmobiliaria-claro")).graficos.acento.principal).toBe(estilo.graficos.acento.principal);
    await expect(cargarEstiloBase("../brand/estilo-video")).rejects.toThrow(/no existe/);
  });
  it("--estilo inmobiliaria-claro lo encuentra sin tenerlo guardado en brand/estilos", async () => {
    const r = await resolverEstilo({ arg: "inmobiliaria-claro", recordado: null, dir: "brand/estilos", actual: "brand/estilo-video.json", isFile: () => false, list: async () => [] });
    expect(r.nombre).toBe("inmobiliaria-claro");
    expect(r.ruta).toBe(info.ruta);
  });
  it("un estilo guardado con el mismo nombre gana al de fábrica", async () => {
    const r = await resolverEstilo({ arg: "inmobiliaria-claro", recordado: null, dir: "d", actual: "a", isFile: () => false, list: async () => [{ nombre: "inmobiliaria-claro", ruta: "d/inmobiliaria-claro.json" }] });
    expect(r.ruta).toBe("d/inmobiliaria-claro.json");
  });
});
