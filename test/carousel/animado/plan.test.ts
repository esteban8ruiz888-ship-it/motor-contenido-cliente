import { describe, expect, it } from "vitest";
import { plainHeading, type Slide } from "../../../src/carousel/schema.ts";
import { fitGancho } from "../../../src/edit/piezas/gancho-apilado.ts";
import { DEFAULT_ESTILO, type EstiloVideo } from "../../../src/edit/style.ts";
import {
  agruparTitulo,
  alturaContenido,
  contenidoDe,
  zonasDe,
  duracionLamina,
  fitTitulo,
  loopProblems,
  planCarrusel,
  planLamina,
  splitStat,
  textosPermitidos,
  type LaminaPlan,
} from "../../../src/carousel/animado/plan.ts";
import { slides } from "../helpers.ts";

const estilo = DEFAULT_ESTILO;
const base = { estilo, conSonido: false, handle: "@marca", tienePng: true };
const todas: Slide[] = Object.values(slides).map((f) => f());
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "").replace(/\s+/g, " ").trim();

describe("agruparTitulo", () => {
  const a = { maxChars: 11, maxLineas: 5, letras: "original" as const };
  it("arma líneas con todas las palabras, marca el acento", () => {
    const l = agruparTitulo("Respondes lo *mismo* una y otra vez", a)!;
    expect(l.map((x) => x.texto).join(" ")).toBe("Respondes lo mismo una y otra vez");
    expect(l[1]).toMatchObject({ texto: "lo mismo", acento: true });
    expect(l.filter((x) => x.acento)).toHaveLength(1);
  });
  it("un conector solo en su línea es chico", () => {
    const l = agruparTitulo("Conversaciones y automatizacion", { ...a, maxChars: 15 })!;
    expect(l.map((x) => x.texto)).toEqual(["Conversaciones", "y", "automatizacion"]);
    expect(l.map((x) => x.chica)).toEqual([false, true, false]);
  });
  it("null si una palabra no cabe o si hacen falta demasiadas líneas", () => {
    expect(agruparTitulo("Una palabraquinceletras", a)).toBeNull();
    const largo = "Respondes siempre lo mismo a cada cliente que pregunta por precios cada día";
    expect(largo.length).toBeGreaterThanOrEqual(70);
    expect(agruparTitulo(largo, a)).toBeNull();
  });
  it("mayúsculas", () => {
    expect(agruparTitulo("Hola *mundo*", { ...a, letras: "mayusculas" })!.map((x) => x.texto)).toEqual(["HOLA MUNDO"]);
  });
  it("nunca pierde ni corta una palabra", () => {
    const frases = [
      ...todas.map((s) => s.heading),
      "El error que *te cuesta horas* cada semana",
      "Así funciona en *3 pasos*",
      "¿Quieres el *recorrido completo*?",
      "Lo que antes hacía *falta*",
      "Deja de *perder ventas* por responder tarde",
      "Cómo dejar de *comparar precios* en 3 pasos",
      "Tus *respuestas*",
      "No medir el *resultado*",
      "Comprar un *bot genérico*",
      "Empieza por *una tarea*",
      "Copiar lo que hace *otro*",
      "Lo que te cuesta *hacerlo a mano*",
      "3 errores al *automatizar*",
      "Esto pasó con una *automatización*",
      "Qué automatizar primero",
      "Automatizar *todo* de una vez",
      "Lo que *cambió*",
      "Conecta tu *WhatsApp* al agente",
      "Automatizar no es *reemplazarte*",
      "5 tareas que *un agente* hace por ti",
      "Tu agenda, *sin huecos*",
    ];
    for (const f of frases) {
      for (const maxChars of [8, 11, 14, 20]) {
        const l = agruparTitulo(f, { maxChars, maxLineas: 8, letras: "original" });
        if (l) expect(l.map((x) => x.texto).join(" ")).toBe(plainHeading(f).split(/\s+/).join(" "));
      }
    }
  });
});

describe("fitTitulo", () => {
  it("da el mismo tamaño que fitGancho con los mismos números", () => {
    const lineas = [
      { texto: "RESPONDES", chica: false, acento: false },
      { texto: "lo", chica: true, acento: false },
      { texto: "MISMO", chica: false, acento: true },
    ];
    const g = estilo.graficos.gancho;
    const rel = (g.chicaRel.min + g.chicaRel.max) / 2;
    // fitGancho fits 88 % of the canvas width; the same arithmetic is fed here.
    const anchoUtil = estilo.lienzo.ancho * 0.88;
    const r = fitTitulo(lineas, { bandaPx: g.zona.abajoPx - g.zona.arribaPx, anchoUtilPx: anchoUtil, anchoEm: g.anchoEm, interlineaEm: g.interlineaEm, chicaRel: rel, minPx: g.pesadaPx.min, maxPx: g.pesadaPx.max });
    const f = fitGancho(lineas, estilo);
    expect(r.ok && f.ok).toBe(true);
    if (r.ok && f.ok) {
      expect(r.px).toBe(f.pesadaPx);
      expect(r.chicaPx).toBe(f.chicaPx);
    }
  });
  it("no cabe cuando la pila es muy alta", () => {
    const lineas = Array.from({ length: 6 }, () => ({ texto: "PALABRA", chica: false, acento: false }));
    const r = fitTitulo(lineas, { bandaPx: 300, anchoUtilPx: 800, anchoEm: 0.76, interlineaEm: 0.95, chicaRel: 0.55, minPx: 84, maxPx: 150 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/no cabe/);
  });
});

describe("splitStat", () => {
  it("separa cifra y unidad", () => {
    expect(splitStat({ value: "350 millones", label: "x" })).toEqual({ valor: "350", unidad: "millones" });
    expect(splitStat({ value: "+120", label: "x" })).toEqual({ valor: "+120", unidad: null });
    expect(splitStat({ value: "40%", label: "x" })).toEqual({ valor: "40%", unidad: null });
    expect(splitStat({ value: "3x", label: "x" })).toEqual({ valor: "3x", unidad: null });
    expect(splitStat({ value: "8 años", label: "x" })).toEqual({ valor: "8", unidad: "años" });
  });
  it("null cuando no se puede", () => {
    expect(splitStat({ value: "1234567890", label: "x" })).toBeNull();
    expect(splitStat({ value: "muchos", label: "x" })).toBeNull();
    expect(splitStat({ value: "5 horitas largas de trabajo diario", label: "x" })).toBeNull();
  });
  it("los separadores de miles son parte del número; la unidad empieza con una letra (hallazgo 7)", () => {
    const nb = "\u00A0";
    expect(splitStat({ value: "1 000", label: "x" })).toEqual({ valor: `1${nb}000`, unidad: null });
    expect(splitStat({ value: "1 000 clientes", label: "x" })).toEqual({ valor: `1${nb}000`, unidad: "clientes" });
    expect(splitStat({ value: "12.000 seguidores", label: "x" })).toEqual({ valor: "12.000", unidad: "seguidores" });
    expect(splitStat({ value: "1,500", label: "x" })).toEqual({ valor: "1,500", unidad: null });
    expect(splitStat({ value: "2,5 millones", label: "x" })).toEqual({ valor: "2,5", unidad: "millones" });
    expect(splitStat({ value: "40 %", label: "x" })).toEqual({ valor: `40${nb}%`, unidad: null });
    expect(splitStat({ value: "5 + 3", label: "x" })).toBeNull();
    expect(splitStat({ value: "10 000 000", label: "x" })).toBeNull();
  });
});

describe("duracionLamina", () => {
  it("sin sonido: 4 s a 30 fps", () => {
    const d = duracionLamina(estilo, false);
    expect(d.frames).toBe(120);
    expect(d.finS).toBeCloseTo(3.9667, 3);
  });
  it("con sonido se ajusta a compases enteros", () => {
    const d = duracionLamina(estilo, true);
    expect(d.frames).toBe(118);
    expect(d.finS).toBeCloseTo(3.9, 6);
    const rapido = structuredClone(estilo) as EstiloVideo;
    rapido.sonido.musica.bpm = 150;
    const r = duracionLamina(rapido, true);
    const barS = 240 / 150;
    expect(Math.abs(r.duracionS / barS - Math.round(r.duracionS / barS))).toBeLessThan(0.02);
  });
  it("nunca menos de 60 cuadros", () => {
    const corto = structuredClone(estilo) as EstiloVideo;
    corto.carrusel.duracionS = 2.5;
    corto.sonido.musica.bpm = 150;
    expect(duracionLamina(corto, true).frames).toBeGreaterThanOrEqual(60);
    expect(duracionLamina(corto, false).frames).toBeGreaterThanOrEqual(60);
  });
});

describe("planLamina", () => {
  it("portada: chip, título, pie y marca, en ese orden", () => {
    const p = planLamina(slides.cover(), 0, base);
    expect(p.diseno).toBe("portada");
    expect(p.bloques.map((b) => b.tipo)).toEqual(["chip", "titulo", "pie", "marca"]);
    expect(p.titulo?.some((l) => l.acento)).toBe(true);
  });
  it("lista: cada fila entra escalonS después de la anterior", () => {
    const p = planLamina(slides.list({ items: ["Uno con ManyChat", "Dos con Zapier", "Tres en Excel", "Cuatro a mano"] }), 3, base);
    expect(p.diseno).toBe("lista");
    const lista = p.bloques.find((b) => b.tipo === "lista")!;
    expect(lista.textos).toHaveLength(4);
    const t = lista.filasS!;
    for (let k = 1; k < 4; k++) expect(t[k]! - t[k - 1]!).toBeCloseTo(estilo.carrusel.entrada.escalonS, 6);
  });
  it("prueba con cifra", () => {
    const p = planLamina(slides.proof({ stat: { value: "8 años", label: "como odontóloga" } }), 4, base);
    expect(p.diseno).toBe("cifra");
    expect(p.bloques.find((b) => b.tipo === "cifra")!.textos).toEqual(["8", "años"]);
  });
  it("una lámina con chat se queda fija y dice por qué", () => {
    const p = planLamina(slides.problem({ visual: { type: "chat", messages: [{ from: "in", text: "hola" }, { from: "out", text: "hola" }] } }), 1, base);
    expect(p.diseno).toBe("fija");
    expect(p.motivoFija).toMatch(/recuadro con información/);
    expect(p.bloques.map((b) => b.tipo)).toEqual(["fija"]);
  });
  it("sin PNG una lámina fija lo dice", () => {
    const p = planLamina(slides.step(), 2, { ...base, tienePng: false });
    expect(p.motivoFija).toMatch(/no encuentro slide-03\.png/);
  });
  it("los íconos no se dibujan ni se nombran", () => {
    const p = planLamina(slides.cover({ visual: { type: "icons", icons: ["robot", "rocket"] } }), 0, base);
    expect(p.diseno).toBe("portada");
    expect(p.bloques.flatMap((b) => b.textos).join(" ")).not.toMatch(/robot|rocket/);
  });
  it("un título de 70 caracteres se queda fijo, sin recortarlo (foco 1)", () => {
    const heading = "Respondes siempre lo mismo a cada cliente que pregunta por *precios* cada día";
    const p = planLamina(slides.problem({ heading }), 1, base);
    expect(p.diseno).toBe("fija");
    expect(p.motivoFija).toMatch(/el título no cabe/);
  });
});

describe("tamaño del título (hallazgo 5)", () => {
  const g = estilo.graficos.gancho;
  const ancho = 1080 - estilo.subtitulos.zonasSeguras.izquierdaPx - estilo.subtitulos.zonasSeguras.derechaPx;
  const cabe = (p: LaminaPlan, banda: number) => {
    const t = p.tituloPx!;
    const alto = p.titulo!.reduce((a, l) => a + (l.chica ? t.chicaPx : t.px) * g.interlineaEm, 0);
    expect(alto).toBeLessThanOrEqual(banda + 0.5);
    for (const l of p.titulo!) expect([...l.texto].length * (l.chica ? t.chicaPx : t.px) * g.anchoEm).toBeLessThanOrEqual(ancho + 1);
  };
  it("un título de 54 caracteres sale a 100 px o más: se prueba del tamaño más grande al más chico", () => {
    const heading = "Tu negocio y tu marca pierden un *cliente* al día, ¡ojo!";
    expect(heading.replace(/\*/g, "")).toHaveLength(54);
    const p = planLamina(slides.problem({ heading }), 1, base);
    expect(p.diseno).toBe("titulo-cuerpo");
    expect(p.tituloPx!.px).toBeGreaterThanOrEqual(100);
    expect(p.titulo!.map((l) => l.texto).join(" ").toLowerCase()).toBe(heading.replace(/\*/g, "").toLowerCase());
    cabe(p, estilo.carrusel.zonas.titulo.abajoPx - estilo.carrusel.zonas.titulo.arribaPx);
  });
  it("un título corto llega al tamaño máximo; nunca baja del mínimo", () => {
    expect(planLamina(slides.problem({ heading: "Lo que *cambió*" }), 1, base).tituloPx!.px).toBe(estilo.carrusel.tituloPx.max);
    for (const s of todas) {
      const p = planLamina(s, 1, base);
      if (p.tituloPx) expect(p.tituloPx.px).toBeGreaterThanOrEqual(estilo.carrusel.tituloPx.min);
    }
  });
});

describe("listas que caben (hallazgo 4)", () => {
  const item = (n: number, i: number) => `${i + 1}. ${"Responde mensajes con calma y orden ".repeat(3)}`.slice(0, n).trim().padEnd(n, "x");
  const lista = (cuantos: number, largo: number, heading = "Qué automatizar") => slides.list({ heading, items: Array.from({ length: cuantos }, (_, i) => item(largo, i)) });
  it("4 filas de 32 caracteres se animan: la letra baja hasta 38 px y la lista toma el espacio que el título no usa", () => {
    const s = lista(4, 32);
    expect(s.items!.every((t) => t.length === 32)).toBe(true);
    const p = planLamina(s, 2, base);
    expect(p.diseno).toBe("lista");
    expect(p.itemPx).toBeLessThanOrEqual(estilo.carrusel.itemPx);
    expect(p.itemPx).toBeGreaterThanOrEqual(38);
    const z = p.zonas!;
    expect(z.contenido.arribaPx).toBeGreaterThanOrEqual(z.titulo.abajoPx);
    expect(z.contenido.abajoPx).toBeLessThanOrEqual(estilo.carrusel.zonas.cuerpo.abajoPx);
    expect(alturaContenido(contenidoDe(s, null), estilo, [], { itemPx: p.itemPx })).toBeLessThanOrEqual(z.contenido.abajoPx - z.contenido.arribaPx);
    const t = p.tituloPx!;
    expect(p.titulo!.reduce((a, l) => a + (l.chica ? t.chicaPx : t.px) * estilo.graficos.gancho.interlineaEm, 0)).toBeLessThanOrEqual(z.titulo.abajoPx - z.titulo.arribaPx + 0.5);
  });
  it("una lista que ya cabía queda igual que antes", () => {
    const p = planLamina(slides.list({ items: ["Responder con ManyChat", "Seguir con Zapier", "Reportes en Excel"] }), 2, base);
    expect(p.itemPx).toBe(estilo.carrusel.itemPx);
    expect(p.zonas).toEqual(zonasDe("lista", estilo));
  });
  it("6 filas de 48 caracteres pueden seguir quedando fijas, con su motivo", () => {
    const p = planLamina(lista(6, 48), 2, base);
    expect(p.diseno).toBe("fija");
    expect(p.motivoFija).toMatch(/el texto no cabe/);
  });
  it("el cierre completo (regalo, texto, pregunta y palabra clave) se anima", () => {
    const s = slides.cta({ commentPrompt: "Comenta GUIA y te la mando" });
    const p = planLamina(s, 6, { ...base, keyword: "GUIA" });
    expect(p.diseno).toBe("titulo-cuerpo");
    expect(p.bloques.find((b) => b.tipo === "cuerpo")!.textos).toEqual(["Guía para automatizar", "Te envío la guía con los pasos para empezar", "Comenta GUIA y te la mando"]);
  });
});

describe("loopProblems (foco 3)", () => {
  it("vacío para cada lámina de ejemplo", () => {
    todas.forEach((s, i) => expect(loopProblems(planLamina(s, i, base))).toEqual([]));
    todas.forEach((s, i) => expect(loopProblems(planLamina(s, i, { ...base, conSonido: true }))).toEqual([]));
  });
  it("rechaza una salida que termina en N/30 (el error del spike)", () => {
    const p = planLamina(slides.cover(), 0, base);
    const malo: LaminaPlan = { ...p, bloques: p.bloques.map((b) => (b.tipo === "titulo" ? { ...b, salidaFinS: p.frames / 30 } : b)) };
    const r = loopProblems(malo);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatch(/titulo/);
  });
  it("rechaza una entrada después de que empieza la salida, y menos de 60 cuadros", () => {
    const p = planLamina(slides.cover(), 0, base);
    expect(loopProblems({ ...p, bloques: p.bloques.map((b) => (b.tipo === "pie" ? { ...b, entradaS: p.finS } : b)) }).join(" ")).toMatch(/pie/);
    expect(loopProblems({ ...p, frames: 30 }).join(" ")).toMatch(/60/);
  });
});

describe("planCarrusel (foco 2)", () => {
  const args = { estilo, conSonido: false, handle: "@marca", pngs: ["slide-01.png", "slide-02.png"] };
  it("un número sin respaldo rechaza todo y lo nombra", () => {
    const c = { slides: [slides.cover(), slides.proof({ stat: { value: "350 millones", label: "de pesos" } })] };
    const r = planCarrusel(c, { ...args, proof: ["8 años como odontóloga"] });
    expect(r).toMatchObject({ ok: false, numeros: ["350"] });
    expect("laminas" in r).toBe(false);
  });
  it("con el número en las pruebas, sale bien", () => {
    const c = { slides: [slides.cover(), slides.proof({ stat: { value: "350 millones", label: "de pesos" } })] };
    const r = planCarrusel(c, { ...args, proof: ["350 millones de pesos en ventas"] });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.laminas).toHaveLength(2);
  });
  it("sin números no hace falta ninguna prueba", () => {
    expect(planCarrusel({ slides: [slides.cover(), slides.problem()] }, { ...args, proof: [] }).ok).toBe(true);
  });
});

describe("textosPermitidos", () => {
  it("tiene cada texto aprobado, doblado, y el handle", () => {
    const s = slides.cta({ commentPrompt: "Comenta cuántos mensajes respondes" });
    const t = textosPermitidos(s, "@marca", "GUIA");
    for (const x of [plainHeading(s.heading), s.body!, s.giftTitle!, s.commentPrompt!, "@marca", "GUIA"]) expect(t).toContain(fold(x));
    const c = textosPermitidos(slides.compare(), null, null);
    expect(c).toContain("antes");
    expect(c).toContain("despues");
  });
});
