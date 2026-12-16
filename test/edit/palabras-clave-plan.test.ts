import { describe, expect, it } from "vitest";
import { buildGraphicsPlan, validateGraphicsPlan } from "../../src/edit/graphics-plan.ts";
import { buildGraphicsPrompt, GraficosPropuestosSchema, proposeGraphics } from "../../src/edit/graphics-propose.ts";
import type { PalabrasClavePieza } from "../../src/edit/piezas/palabras-clave.ts";
import type { CierrePieza } from "../../src/edit/piezas/cierre.ts";
import type { Word } from "../../src/edit/schemas.ts";
import { findFigures } from "../../src/edit/spoken-numbers.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import type { RunJsonArgs } from "../../src/runner/runner.ts";

const estilo = DEFAULT_ESTILO;
const huellas = { palabras: "hp", subtitulos: "hs" };
// 40 words, one every 0.4 s, 0.3 s long: word k says at 0.4k.
const TEXTOS = "hola mira esta cabaña espectacular en la pradera tiene sala comedor cocina abierta con barbecue y mucha naturaleza alrededor para que disfrutes en familia cada fin de semana sin afanes y con total privacidad escríbenos hoy".split(" ");
const words: Word[] = TEXTOS.map((texto, i) => ({ i, texto, inicio: Math.round(i * 0.4 * 1000) / 1000, fin: Math.round((i * 0.4 + 0.3) * 1000) / 1000 }));
const DUR = 16.5;
const claves = (plan: { piezas: { tipo: string }[] }) => plan.piezas.filter((p) => p.tipo === "palabras-clave") as PalabrasClavePieza[];
const base = { words, duracionS: DUR, estilo, huellas, acento: "principal" as const, ganchos: [], candidatos: [] };

describe("buildGraphicsPlan con palabras clave", () => {
  it("arma los bloques dentro de los tramos de apoyo y los valida", () => {
    const { plan, avisos } = buildGraphicsPlan({
      ...base,
      claves: [{ lineas: [{ i: 4, chica: false }] }, { lineas: [{ i: 9, chica: false }] }, { lineas: [{ i: 14, chica: false }] }],
      apoyos: [{ ini: 1.5, fin: 4.0 }, { ini: 5.5, fin: 7.0 }],
    });
    // word 4 at 1.6 s (inside), word 9 (sala) at 3.6 s (inside), word 14 at 5.6 s (inside the second span)
    expect(claves(plan).map((k) => k.lineas[0]!.texto)).toEqual(["espectacular", "sala", "barbecue"]);
    expect(avisos.filter((x) => !x.includes("gancho"))).toEqual([]);
    expect(validateGraphicsPlan(plan, words, DUR, estilo)).toMatchObject({ ok: true });
  });
  it("una palabra fuera de todo tramo de apoyo se descarta con aviso", () => {
    const { plan, avisos } = buildGraphicsPlan({ ...base, claves: [{ lineas: [{ i: 20, chica: false }] }], apoyos: [{ ini: 1.5, fin: 4.0 }] });
    expect(claves(plan)).toHaveLength(0);
    expect(avisos.join(" ")).toMatch(/fuera de las tomas de apoyo/);
  });
  it("sin apoyos dados, vale en cualquier parte", () => {
    const { plan } = buildGraphicsPlan({ ...base, claves: [{ lineas: [{ i: 20, chica: false }] }] });
    expect(claves(plan)).toHaveLength(1);
  });
  it("el bloque no se pasa del final del tramo de apoyo", () => {
    const { plan } = buildGraphicsPlan({ ...base, claves: [{ lineas: [{ i: 4, chica: false }] }], apoyos: [{ ini: 1.5, fin: 2.0 }] });
    expect(claves(plan)[0]!.fin).toBeLessThanOrEqual(2.0);
  });
  it("dos bloques que se pisan: queda el primero y se avisa", () => {
    const { plan, avisos } = buildGraphicsPlan({
      ...base,
      claves: [{ lineas: [{ i: 4, chica: false }, { i: 5, chica: false }] }, { lineas: [{ i: 5, chica: false }] }],
    });
    expect(claves(plan)).toHaveLength(1);
    expect(avisos.join(" ")).toMatch(/se pisaba|caía sobre/);
  });
  it("dos palabras clave en palabras seguidas sobreviven las dos: la primera se va cuando entra la segunda", () => {
    const { plan, avisos } = buildGraphicsPlan({ ...base, claves: [{ lineas: [{ i: 4, chica: false }] }, { lineas: [{ i: 5, chica: false }] }] });
    const k = claves(plan);
    expect(k.map((x) => x.lineas[0]!.texto)).toEqual(["espectacular", "en"]);
    expect(k[0]!.fin).toBeCloseTo(k[1]!.inicio, 3);
    expect(k[0]!.fin).toBeLessThanOrEqual(k[1]!.inicio + 1e-9);
    expect(avisos.join(" ")).not.toMatch(/caía sobre/);
  });
  it("una palabra clave justo antes de una cifra gigante se va cuando entra la cifra", () => {
    const w: Word[] = "hola mira esta cabaña 350 millones pesos".split(" ").map((texto, i) => ({ i, texto, inicio: Math.round(i * 0.4 * 1000) / 1000, fin: Math.round((i * 0.4 + 0.3) * 1000) / 1000 }));
    const { plan, avisos } = buildGraphicsPlan({ ...base, words: w, duracionS: 4, candidatos: findFigures(w), claves: [{ lineas: [{ i: 3, chica: false }] }] });
    const cifra = plan.piezas.find((p) => p.tipo === "cifra-gigante")!;
    expect(cifra).toBeDefined();
    expect(claves(plan)).toHaveLength(1);
    expect(claves(plan)[0]!.fin).toBeLessThanOrEqual((cifra as { inicio: number }).inicio + 1e-9);
    expect(avisos.join(" ")).not.toMatch(/caía sobre/);
  });
  it("los colores de acento se alternan entre bloques seguidos", () => {
    const { plan } = buildGraphicsPlan({ ...base, claves: [{ lineas: [{ i: 4, chica: false }] }, { lineas: [{ i: 9, chica: false }] }, { lineas: [{ i: 14, chica: false }] }] });
    const col = claves(plan).map((k) => k.lineas[0]!.color);
    expect(col).toEqual([estilo.graficos.acento.principal, estilo.graficos.acento.lujo, estilo.graficos.acento.principal]);
  });
  it("una palabra que no existe se descarta con aviso", () => {
    const { plan, avisos } = buildGraphicsPlan({ ...base, claves: [{ lineas: [{ i: 999, chica: false }] }] });
    expect(claves(plan)).toHaveLength(0);
    expect(avisos.join(" ")).toContain("palabra clave");
  });
});

describe("buildGraphicsPlan con cierre", () => {
  const cierre = (plan: { piezas: { tipo: string }[] }) => plan.piezas.find((p) => p.tipo === "cierre") as CierrePieza | undefined;
  it("pone la tarjeta final en la cola después de la última palabra", () => {
    const w = words.slice(0, 20);
    const { plan } = buildGraphicsPlan({ ...base, words: w, duracionS: 10, cierre: { llamado: "escríbenos", detalle: "y agendamos una visita" } });
    const c = cierre(plan);
    expect(c).toBeDefined();
    expect(c!.inicio).toBeGreaterThanOrEqual(w[19]!.fin);
    expect(c!.fin).toBe(10);
    expect(validateGraphicsPlan(plan, w, 10, estilo)).toMatchObject({ ok: true });
  });
  it("con la cola de 2,5 s la tarjeta sale siempre, termina con el video y ningún otro gráfico se queda encima", () => {
    // The last word is a keyword: before, its block held on into the tail and the card was dropped («caía sobre otro gráfico»).
    const dur = words[words.length - 1]!.fin + 0.4 + 2.5;
    const { plan, avisos } = buildGraphicsPlan({ ...base, duracionS: dur, cierre: { llamado: "Lema de prueba", detalle: "Marca de prueba" }, claves: [{ lineas: [{ i: words.length - 1, chica: false }] }] });
    const c = cierre(plan);
    expect(c).toBeDefined();
    expect(c!.fin).toBe(Math.round(dur * 1000) / 1000);
    expect(c!.fin - c!.inicio).toBeCloseTo(2.5, 3);
    expect(c!.inicio).toBeGreaterThanOrEqual(words[words.length - 1]!.fin);
    expect(claves(plan)).toHaveLength(1);
    expect(claves(plan)[0]!.fin).toBeLessThanOrEqual(c!.inicio + 1e-9);
    expect(avisos.join(" ")).not.toMatch(/cierre/);
    expect(plan.duracionS).toBe(dur);
    expect(validateGraphicsPlan(plan, words, dur, estilo)).toMatchObject({ ok: true });
  });
  it("si al final se ve a quien habla, la tarjeta va debajo de la cara; si la cubre entera una toma de la casa, centrada", () => {
    const dur = words[words.length - 1]!.fin + 0.4 + 2.5;
    const texto = { llamado: "Lema de prueba", detalle: "Marca de prueba" };
    const persona = cierre(buildGraphicsPlan({ ...base, duracionS: dur, cierre: texto }).plan)!;
    expect(persona.posicion).toBe("abajo");
    // a house take that ends before the card does not hide the speaker under it
    const corta = cierre(buildGraphicsPlan({ ...base, duracionS: dur, cierre: texto, apoyos: [{ ini: dur - 6, fin: dur - 1 }] }).plan)!;
    expect(corta.posicion).toBe("abajo");
    const casa = cierre(buildGraphicsPlan({ ...base, duracionS: dur, cierre: texto, apoyos: [{ ini: dur - 6, fin: dur }] }).plan)!;
    expect(casa.posicion).toBeUndefined();
    expect(validateGraphicsPlan(buildGraphicsPlan({ ...base, duracionS: dur, cierre: texto }).plan, words, dur, estilo)).toMatchObject({ ok: true });
  });
  it("sin cola después de lo dicho, no hay tarjeta (y no es un error)", () => {
    const { plan, avisos } = buildGraphicsPlan({ ...base, cierre: { llamado: "escríbenos" }, duracionS: words[words.length - 1]!.fin + 0.2 });
    expect(cierre(plan)).toBeUndefined();
    expect(avisos.join(" ")).not.toMatch(/cierre/);
  });
});

describe("proposeGraphics ofrece palabras clave en los tramos de apoyo", () => {
  function fake(answer: unknown) {
    const calls: RunJsonArgs<unknown>[] = [];
    return {
      calls,
      runner: {
        async runJson<T>(a: RunJsonArgs<T>): Promise<T> {
          calls.push(a as RunJsonArgs<unknown>);
          return a.schema.parse(answer) as T;
        },
      },
    };
  }
  it("el prompt lista los tramos de apoyo y las palabras dentro; sin apoyos no pide palabras clave", () => {
    const con = buildGraphicsPrompt({ words, estilo, candidatos: [], apoyos: [{ ini: 1.5, fin: 4.0 }] }).prompt;
    expect(con).toContain("palabras clave");
    expect(con).toContain("[4] espectacular");
    expect(con).toContain('"claves"');
    expect(con).toContain("Nunca un adjetivo ni un adverbio solo");
    expect(con).toContain("aunque se digan mientras ella habla a cámara");
    const sin = buildGraphicsPrompt({ words, estilo, candidatos: [] }).prompt;
    expect(sin).not.toContain("palabras clave");
    expect(sin).not.toContain('"claves"');
  });
  it("el esquema deja las claves vacías por defecto y no admite texto libre", () => {
    expect(GraficosPropuestosSchema.parse({ acento: "principal", ganchos: [], cifras: [] }).claves).toEqual([]);
    const r = GraficosPropuestosSchema.parse({ acento: "principal", ganchos: [], cifras: [], claves: [{ lineas: [{ i: 3, chica: false, texto: "inventado" }] }] });
    expect(r.claves[0]!.lineas[0]).toEqual({ i: 3, chica: false });
  });
  it("arma las que Claude elige (código escribe el texto) y la clave de caché cambia con los apoyos", async () => {
    const f = fake({ acento: "principal", ganchos: [], cifras: [], claves: [{ lineas: [{ i: 9, chica: false }] }, { lineas: [{ i: 21, chica: false }] }] });
    const r = await proposeGraphics({ runner: f.runner, words, duracionS: DUR, estilo, huellas, apoyos: [{ ini: 1.5, fin: 4.0 }] });
    // Claude's word stays first; the code may add another in the same (2,5 s) span, and the stray one is dropped.
    expect(claves(r.plan).flatMap((k) => k.lineas.map((l) => l.texto))).toContain("sala");
    expect(claves(r.plan).length).toBeLessThanOrEqual(2);
    expect(r.avisos.join(" ")).toMatch(/fuera de las tomas de apoyo/);
    expect(f.calls[0]!.cacheKeyParts?.length).toBe(3);
  });
  it("sin apoyos ignora las claves aunque Claude las mande", async () => {
    const f = fake({ acento: "principal", ganchos: [], cifras: [], claves: [{ lineas: [{ i: 4, chica: false }] }] });
    const r = await proposeGraphics({ runner: f.runner, words, duracionS: DUR, estilo, huellas });
    expect(claves(r.plan)).toHaveLength(0);
  });
  it("con cierre en marca y cola, la tarjeta se arma sola", async () => {
    const f = fake({ acento: "principal", ganchos: [], cifras: [] });
    const w = words.slice(0, 20);
    const r = await proposeGraphics({ runner: f.runner, words: w, duracionS: 10, estilo, huellas, cierre: { llamado: "escríbenos" } });
    expect(r.plan.piezas.some((p) => p.tipo === "cierre")).toBe(true);
  });
});

describe("palabras clave en frases (autoClaves)", () => {
  // 0.4 s per word. Talking until 2.0 s, then a B-roll span 2.0–6.0 s.
  const T2 = "hola mira Ruitoque Golf Club. Una cocina integral abierta con un disponible, piso inferior ideal para el exterior de la casa".split(" ");
  const w2: Word[] = T2.map((texto, i) => ({ i, texto, inicio: Math.round(i * 0.4 * 1000) / 1000, fin: Math.round((i * 0.4 + 0.3) * 1000) / 1000 }));
  const textos = (plan: { piezas: { tipo: string }[] }) => claves(plan).map((k) => k.lineas.map((l) => l.texto).join("/"));
  const run = (c: { lineas: { i: number; chica: boolean }[] }[], extra: Record<string, unknown> = {}) =>
    buildGraphicsPlan({ ...base, words: w2, duracionS: 8, claves: c, apoyos: [{ ini: 2.0, fin: 6.0 }], autoClaves: true, ...extra });

  it("una palabra de Claude que es un adjetivo toma su sustantivo: «integral» → cocina / integral", () => {
    const { plan } = run([{ lineas: [{ i: 7, chica: false }] }]);
    expect(textos(plan)).toContain("cocina/integral");
    const k = claves(plan).find((x) => x.lineas.some((l) => l.texto === "integral"))!;
    expect(k.lineas[0]).toMatchObject({ texto: "cocina", chica: true });
    expect(k.lineas[1]).toMatchObject({ texto: "integral", chica: false });
    expect(k.lineas[0]!.px).toBeLessThan(k.lineas[1]!.px);
  });
  it("la frase no empieza antes que el tramo de apoyo: si el sustantivo queda fuera, el adjetivo se descarta y un sustantivo queda solo", () => {
    // «cocina» (2.4 s) is outside a span that opens at 2.6 s; «integral» (2.8 s) inside has nothing else to lean on.
    const { plan } = run([{ lineas: [{ i: 7, chica: false }] }], { apoyos: [{ ini: 2.6, fin: 6.0 }] });
    for (const k of claves(plan).filter((x) => x.lineas.some((l) => ["cocina", "integral"].includes(l.texto)))) expect(k.inicio).toBeGreaterThanOrEqual(2.6 - 0.04);
    expect(textos(plan)).not.toContain("integral");
  });
  it("un adjetivo suelto de Claude («disponible») se descarta con aviso; nunca sale solo", () => {
    const { plan, avisos } = run([{ lineas: [{ i: 11, chica: false }] }]);
    expect(textos(plan)).not.toContain("disponible");
    expect(avisos.join(" ")).toMatch(/disponible/);
    for (const k of claves(plan)) expect(k.lineas.map((l) => l.texto)).not.toEqual(["disponible"]);
  });
  it("el relleno automático arma frases, no palabras sueltas: «piso / inferior»", () => {
    const { plan } = run([]);
    expect(textos(plan)).toContain("piso/inferior");
    expect(textos(plan).every((t) => !["inferior", "integral", "exterior", "disponible", "abierta"].includes(t))).toBe(true);
  });
  it("un lugar que se dice en una toma hablada (fuera del apoyo) también lleva su bloque", () => {
    const { plan } = run([]);
    const k = claves(plan).find((x) => x.lineas.some((l) => l.texto === "ruitoque"))!;
    expect(k).toBeDefined();
    expect(k.lineas.map((l) => l.texto)).toEqual(["ruitoque", "golf club"]);
    expect(k.inicio).toBeLessThan(2.0);
    expect(validateGraphicsPlan(plan, w2, 8, estilo)).toMatchObject({ ok: true });
  });
  it("un nombre de lugar manda sobre lo que Claude eligió encima: «mira Ruitoque» no se come «Golf Club»", () => {
    const { plan } = run([{ lineas: [{ i: 1, chica: true }, { i: 2, chica: false }] }]);
    expect(textos(plan)).toContain("ruitoque/golf club");
    expect(textos(plan).filter((t) => t.includes("ruitoque"))).toHaveLength(1);
  });
  it("un lugar que Whisper escribió en minúscula entra por el vocabulario («nombres»), aunque abra una oración", () => {
    const T5 = "mira Ruitoque Golf Club. piedecuesta. Cuentas con sala comedor y cocina abierta".split(" ");
    const w5: Word[] = T5.map((texto, i) => ({ i, texto, inicio: Math.round(i * 0.4 * 1000) / 1000, fin: Math.round((i * 0.4 + 0.3) * 1000) / 1000 }));
    const sin = buildGraphicsPlan({ ...base, words: w5, duracionS: 8, claves: [], apoyos: [{ ini: 0, fin: 1.4 }], autoClaves: true });
    const con = buildGraphicsPlan({ ...base, words: w5, duracionS: 8, claves: [], apoyos: [{ ini: 0, fin: 1.4 }], autoClaves: true, nombres: ["Piedecuesta", "Ruitoque"] });
    expect(textos(sin.plan)).not.toContain("piedecuesta");
    expect(textos(con.plan)).toContain("piedecuesta");
  });
  it("si el «la» de «la pradera» cae sobre el gancho, el nombre solo entra después", () => {
    const T4 = "te presentamos esta cabaña en el conjunto La Pradera dentro del exclusivo condominio y mucho más".split(" ");
    const w4: Word[] = T4.map((texto, i) => ({ i, texto, inicio: Math.round(i * 0.4 * 1000) / 1000, fin: Math.round((i * 0.4 + 0.3) * 1000) / 1000 }));
    // hook: «presentamos esta cabaña» 0.4–3.0 s; «la» starts at 2.8 s, «pradera» at 3.2 s
    const gancho = [{ i: 1, chica: false }, { i: 2, chica: true }, { i: 3, chica: false }];
    const { plan } = buildGraphicsPlan({ ...base, words: w4, duracionS: 8, ganchos: [gancho], claves: [], apoyos: [{ ini: 0, fin: 8 }], autoClaves: true });
    const g = plan.piezas.find((p) => p.tipo === "gancho-apilado") as { opciones: { fin: number }[] } | undefined;
    const k = claves(plan).find((x) => x.lineas.some((l) => l.texto === "pradera"));
    if (g && k && k.lineas.length === 1) expect(k.inicio).toBeGreaterThanOrEqual(g.opciones[0]!.fin - 1e-9);
    expect(validateGraphicsPlan(plan, w4, 8, estilo)).toMatchObject({ ok: true });
  });
  it("la llamada final («contáctame y agendamos») lleva su bloque aunque se diga hablando", () => {
    const T3 = "tiene sala comedor cocina integral abierta con barbecue y naturaleza. si te interesa contáctame y agendamos una visita".split(" ");
    const w3: Word[] = T3.map((texto, i) => ({ i, texto, inicio: Math.round(i * 0.4 * 1000) / 1000, fin: Math.round((i * 0.4 + 0.3) * 1000) / 1000 }));
    const { plan } = buildGraphicsPlan({ ...base, words: w3, duracionS: 9, claves: [], apoyos: [{ ini: 0, fin: 3.5 }], autoClaves: true });
    const k = claves(plan).find((x) => x.lineas.some((l) => l.texto === "agendamos"))!;
    expect(k.lineas.map((l) => l.texto)).toEqual(["contáctame y", "agendamos"]);
    expect(validateGraphicsPlan(plan, w3, 9, estilo)).toMatchObject({ ok: true });
  });
  it("los bloques de lugar respetan el máximo por video", () => {
    const letras = (k: number) => String.fromCharCode(97 + (k % 26)) + String.fromCharCode(97 + (Math.floor(k / 26) % 26));
    const largo = Array.from({ length: 40 }, (_, k) => `en Lugar${letras(k)} Norte${letras(k)}`).join(" ").split(" ");
    const ww: Word[] = largo.map((texto, i) => ({ i, texto, inicio: Math.round(i * 0.7 * 1000) / 1000, fin: Math.round((i * 0.7 + 0.3) * 1000) / 1000 }));
    const { plan } = buildGraphicsPlan({ ...base, words: ww, duracionS: 90, claves: [], apoyos: [{ ini: 0, fin: 5 }], autoClaves: true });
    expect(claves(plan).length).toBeLessThanOrEqual(16);
    expect(claves(plan).length).toBeGreaterThan(0);
  });
});
