import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildCierre, cargarCierreTexto, CIERRE_COLA_S, cierreHtml, CierrePiezaSchema, colaDeCierreS, validateCierre, zonaCierre } from "../../src/edit/piezas/cierre.ts";
import { sinCierre } from "../../src/edit/piezas/graficos.ts";
import { PIEZAS } from "../../src/edit/piezas/registro.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";

const estilo = DEFAULT_ESTILO;

describe("cargarCierreTexto", () => {
  it("sin brand/cierre.json no hay tarjeta: ni «escríbenos» ni la oferta (nada inventado)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cierre-"));
    mkdirSync(join(dir, "brand"));
    expect(cargarCierreTexto(dir)).toBeNull();
    writeFileSync(join(dir, "brand", "offers.md"), "# Ofertas\n\n## a\n- name: A\n- type: servicio\n- cta: comment_keyword\n- keyword: AGENDA\n- link: ninguno\n");
    expect(cargarCierreTexto(dir)).toBeNull();
    expect(colaDeCierreS(dir)).toBe(0);
  });
  it("con cierre.json activo y con datos hay tarjeta y el video se alarga 2,5 s; apagado o vacío, no", () => {
    const dir = mkdtempSync(join(tmpdir(), "cierre-"));
    mkdirSync(join(dir, "brand"));
    writeFileSync(join(dir, "brand", "cierre.json"), JSON.stringify({ llamado: "visítanos" }));
    expect(cargarCierreTexto(dir)).toEqual({ llamado: "visítanos" });
    expect(colaDeCierreS(dir)).toBe(2.5);
    expect(CIERRE_COLA_S).toBe(2.5);
    writeFileSync(join(dir, "brand", "cierre.json"), JSON.stringify({ activo: false, nombre: "Marca de prueba" }));
    expect(colaDeCierreS(dir)).toBe(0);
    writeFileSync(join(dir, "brand", "cierre.json"), JSON.stringify({ activo: true }));
    expect(colaDeCierreS(dir)).toBe(0);
    writeFileSync(join(dir, "brand", "cierre.json"), "{ roto");
    expect(colaDeCierreS(dir)).toBe(0);
  });
});

describe("buildCierre", () => {
  it("arma la tarjeta final con el llamado grande y el detalle chico, dentro del ancho", () => {
    const r = buildCierre({ texto: { llamado: "escríbenos", detalle: "y agendamos una visita" }, estilo, duracionS: 12, inicio: 10.2, id: "cierre" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(CierrePiezaSchema.safeParse(r.pieza).success).toBe(true);
    expect(r.pieza.lineas.map((l) => l.texto)).toEqual(["escríbenos", "y agendamos una visita"]);
    expect(r.pieza.lineas[0]!.px).toBeGreaterThan(r.pieza.lineas[1]!.px);
    expect(r.pieza).toMatchObject({ inicio: 10.2, fin: 12 });
    expect(validateCierre(r.pieza, 12, estilo)).toEqual({ errores: [], avisos: [] });
  });
  it("un contacto largo no rompe la validación: o cabe en piso o no se arma", () => {
    const r = buildCierre({ texto: { llamado: "escríbenos", contacto: "Escríbenos al WhatsApp +57 300 123 4567" }, estilo, duracionS: 12, inicio: 10, id: "c" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/largo/);
  });
  it("sin detalle ni contacto, una sola línea", () => {
    const r = buildCierre({ texto: { llamado: "escríbenos" }, estilo, duracionS: 12, inicio: 10, id: "c" });
    expect(r.ok && r.pieza.lineas.length).toBe(1);
  });
  it("un llamado ancho baja de tamaño", () => {
    const r = buildCierre({ texto: { llamado: "agenda tu visita hoy mismo" }, estilo, duracionS: 12, inicio: 10, id: "c" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(26 * (r.pieza.lineas[0] as { px: number }).px * estilo.graficos.gancho.anchoEm).toBeLessThanOrEqual(estilo.lienzo.ancho * 0.88);
  });
  it("sin tiempo para verse no se arma", () => {
    expect(buildCierre({ texto: { llamado: "escríbenos" }, estilo, duracionS: 12, inicio: 11.9, id: "c" }).ok).toBe(false);
  });
});

describe("cierreHtml y registro", () => {
  const p = (() => {
    const r = buildCierre({ texto: { llamado: "escríbenos", detalle: "y agendamos una visita" }, estilo, duracionS: 12, inicio: 10, id: "cierre" });
    if (!r.ok) throw new Error(r.motivo);
    return r.pieza;
  })();
  it("un clip con la animación en los hijos", () => {
    const h = cierreHtml(p, { estilo, acento: "principal", words: [] });
    expect(h.clips).toMatch(/class="clip g-cierre" id="g-cierre" data-start="10.000" data-duration="2.000"/);
    const clipTag = h.clips.match(/<div class="clip[^>]*>/)![0];
    expect(clipTag).not.toContain("transform");
    expect(h.clips).toContain("escríbenos");
    expect(h.clips).toContain("y agendamos una visita");
  });
  it("va centrada dentro de la zona segura, sobre un panel oscuro suave, y no pegada arriba", () => {
    const h = cierreHtml(p, { estilo, acento: "principal", words: [] });
    const css = h.css.join("\n");
    const z = estilo.subtitulos.zonasSeguras;
    expect(css).toContain(`.cr-zona{position:absolute;top:${z.arribaPx}px;bottom:${z.abajoPx}px;`);
    expect(css).toMatch(/\.cr-zona\{[^}]*align-items:center;justify-content:center/);
    expect(css).toMatch(/\.cr-in\{[^}]*background:rgba\(/);
    expect(css).toMatch(/\.cr-in\{[^}]*border-radius:/);
    expect(css).toMatch(/\.cr-velo\{[^}]*background:rgba\(0, ?0, ?0/);
    expect(h.clips).toContain('<div class="cr-velo"></div>');
  });
  describe("con una persona en el cuadro la tarjeta va debajo de la cara, nunca encima", () => {
    const texto = { llamado: "Lema de prueba", detalle: "Marca de prueba", contacto: "@marcadeprueba" };
    const abajo = (() => {
      const r = buildCierre({ texto, estilo, duracionS: 12, inicio: 9.5, id: "cierre", bajoLaCara: true });
      if (!r.ok) throw new Error(r.motivo);
      return r.pieza;
    })();
    const alto = estilo.lienzo.alto;
    const fondo = alto - estilo.subtitulos.zonasSeguras.abajoPx;

    it("la pieza guarda dónde va y la tarjeta se apoya en el borde de abajo de la zona segura, por debajo del 45 % de arriba (la cara)", () => {
      expect(abajo.posicion).toBe("abajo");
      expect(CierrePiezaSchema.safeParse(abajo).success).toBe(true);
      const css = cierreHtml(abajo, { estilo, acento: "principal", words: [] }).css.join("\n");
      expect(css).toContain(`.cr-zona{position:absolute;top:${Math.round(alto * 0.45)}px;bottom:${estilo.subtitulos.zonasSeguras.abajoPx}px;`);
      expect(css).toMatch(/\.cr-zona\{[^}]*align-items:flex-end;justify-content:center/);
    });

    it("la tarjeta de tres líneas ocupa la franja de abajo: empieza pasado el 55 % del alto y termina en la zona segura", () => {
      const z = zonaCierre(abajo, estilo);
      expect(z.abajoPx).toBe(fondo);
      expect(z.arribaPx / alto).toBeGreaterThan(0.55);
      expect(z.arribaPx / alto).toBeLessThan(0.7);
      expect(validateCierre(abajo, 12, estilo)).toEqual({ errores: [], avisos: [] });
    });

    it("con logo sigue debajo de la cara: si no cabe en la franja, el texto se achica o el logo se queda fuera", () => {
      const r = buildCierre({ texto: { ...texto, logo: "assets/logo.png" }, estilo, duracionS: 12, inicio: 9.5, id: "cierre", bajoLaCara: true });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(zonaCierre(r.pieza, estilo).arribaPx).toBeGreaterThanOrEqual(Math.round(alto * 0.45));
      expect(validateCierre(r.pieza, 12, estilo).errores).toEqual([]);
    });

    it("una tarjeta que no cabe debajo de la cara no pasa la validación", () => {
      const alta = { ...abajo, logo: "assets/logo.png", lineas: [0, 1, 2, 3].map(() => ({ ...abajo.lineas[0]!, texto: "x", px: 92 })) };
      const corto = { ...estilo, lienzo: { ...estilo.lienzo, alto: 1400 } };
      expect(validateCierre(alta, 12, corto).errores.join(" ")).toMatch(/no cabe debajo de la cara/);
    });

    it("sin persona (o un plan de antes, sin el campo) sigue centrada", () => {
      expect(p.posicion).toBeUndefined();
      const z = zonaCierre(p, estilo);
      const seg = estilo.subtitulos.zonasSeguras;
      expect((z.arribaPx + z.abajoPx) / 2).toBeCloseTo((seg.arribaPx + alto - seg.abajoPx) / 2, 0);
    });
  });

  it("interlineado cómodo: cada línea respira y hay aire entre una y otra", () => {
    const css = cierreHtml(p, { estilo, acento: "principal", words: [] }).css.join("\n");
    expect(css).toMatch(/\.cl\{[^}]*line-height:1\.25/);
    expect(css).toMatch(/\.cl\+\.cl\{margin-top:\d+px\}/);
  });
  it("entra suave y sin rebote, con la fuente de la marca, sea cual sea la animación de texto del estilo", () => {
    const rebote = { ...estilo, graficos: { ...estilo.graficos, animacionTexto: "golpe-rebote" as const } };
    for (const e of [estilo, rebote]) {
      const h = cierreHtml(p, { estilo: e, acento: "principal", words: [] });
      const css = h.css.join("\n");
      const curvas = [...css.matchAll(/cubic-bezier\(([^)]+)\)/g)].map((m) => m[1]!.split(",").map(Number));
      expect(curvas.length).toBeGreaterThan(0);
      // A curve bounces when it goes past its end value: its control points leave 0..1 on the y axis.
      for (const c of curvas) expect(c[1]! >= 0 && c[1]! <= 1 && c[3]! >= 0 && c[3]! <= 1).toBe(true);
      expect(css).not.toMatch(/scale\(1\.[0-9]/);
      expect(css).toContain(`font-family:"${e.graficos.gancho.pesada.familia}"`);
      expect(h.fuentes[0]!.archivo).toBe(e.graficos.gancho.pesada.archivo);
    }
  });
  it("el lema va en el color de la marca y lo demás en un color que se lee sobre el panel", () => {
    expect(p.lineas[0]!.color).toBe(estilo.graficos.acento.principal);
    expect(p.lineas[1]!.color).not.toBe(estilo.graficos.acento.principal);
  });
  it("con un color de marca oscuro el panel es claro, para que el lema se lea", () => {
    const oscuro = { ...estilo, graficos: { ...estilo.graficos, acento: { ...estilo.graficos.acento, principal: "#1B3A2B" } } } as typeof estilo;
    const r = buildCierre({ texto: { llamado: "Vive en calma", detalle: "Marca de prueba" }, estilo: oscuro, duracionS: 12, inicio: 10, id: "cierre" });
    if (!r.ok) throw new Error(r.motivo);
    const css = cierreHtml(r.pieza, { estilo: oscuro, acento: "principal", words: [] }).css.join("\n");
    expect(css).toMatch(/\.cr-in\{[^}]*background:rgba\(255, ?255, ?255/);
    expect(r.pieza.lineas[1]!.color).toBe("#16181D");
  });
  it("el lema no es gigante: deja sitio para el nombre y el contacto, y todo cabe en la zona segura", () => {
    const r = buildCierre({ texto: { llamado: "Vive en calma", detalle: "Marca de prueba", contacto: "+00 000 000 0000  ·  @marcadeprueba", logo: "data:image/png;base64,AAAA" }, estilo, duracionS: 12, inicio: 9.5, id: "cierre" });
    if (!r.ok) throw new Error(r.motivo);
    expect(r.pieza.lineas[0]!.px).toBeLessThanOrEqual(96);
    expect(r.pieza.lineas.every((l) => l.px >= 40)).toBe(true);
    expect(validateCierre(r.pieza, 12, estilo)).toEqual({ errores: [], avisos: [] });
  });
  it("registrada: no repite palabras dichas y no suena", () => {
    expect(PIEZAS.cierre.cubre(p, 0)).toEqual([]);
    expect(PIEZAS.cierre.eventosSonido(p, 0, estilo)).toEqual([]);
    expect(PIEZAS.cierre.ventanas(p, estilo)).toEqual([[{ inicio: 10, fin: 12 }]]);
  });
  it("los subtítulos no se muestran durante la tarjeta: el que empieza en ella sale y el que la pisa termina donde empieza", () => {
    const ev = (id: number, inicio: number, fin: number) => ({ id, inicio, fin, texto: "x", palabras: [id] });
    const concretas = [{ pieza: p, opcion: 0, ventana: { inicio: p.inicio, fin: p.fin }, cubre: [] }];
    const r = sinCierre([ev(0, 8, 9), ev(1, 9.5, 10.4), ev(2, 10.1, 11)] as never, concretas as never);
    expect(r.map((e) => [e.id, e.inicio, e.fin])).toEqual([[0, 8, 9], [1, 9.5, 10]]);
    expect(sinCierre([ev(0, 8, 12)] as never, [] as never)).toHaveLength(1);
  });
});
