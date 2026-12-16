import { describe, expect, it } from "vitest";
import { avisoDeMuestreo, muestreoVigilado, aplicarContrasteAFondo, aplicarContrasteASubtitulos, decidirContraste, lumaDeSignalstats, luminanciaRelativa, objetivoRatio, oscurecerMismoTono, ratioContraste, regionDeBloque, regionDeSubtitulo, tonoHsl } from "../../src/edit/contraste-fondo.ts";
import type { GraphicsPlan } from "../../src/edit/graphics-plan.ts";
import { palabrasClaveHtml, PalabrasClavePiezaSchema } from "../../src/edit/piezas/palabras-clave.ts";
import type { PalabrasClavePieza } from "../../src/edit/piezas/palabras-clave.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";

const estilo = DEFAULT_ESTILO;
const clave = (id: string, inicio: number, fin: number, color = "#C8EE82"): PalabrasClavePieza => ({
  id,
  tipo: "palabras-clave",
  capa: "delante",
  lineas: [
    { i: 0, texto: "cocina", chica: true, px: 79, color: "#FFFFFF" },
    { i: 1, texto: "integral", chica: false, px: 198, color },
  ],
  inicio,
  fin,
});
const plan = (piezas: GraphicsPlan["piezas"]): GraphicsPlan => ({ version: 1, palabrasHuella: "a", subtitulosHuella: "b", estiloHuella: "c", duracionS: 20, acento: "principal", piezas });

describe("luminancia y ratio (WCAG)", () => {
  it("blanco 1, negro 0, y el ratio negro/blanco es 21", () => {
    expect(luminanciaRelativa("#FFFFFF")).toBeCloseTo(1, 4);
    expect(luminanciaRelativa("#000000")).toBeCloseTo(0, 4);
    expect(ratioContraste(1, 0)).toBeCloseTo(21, 3);
    expect(ratioContraste(0, 1)).toBeCloseTo(21, 3);
  });
  it("oscurecer conserva el tono y baja la luminosidad", () => {
    const base = "#C8EE82";
    const o = oscurecerMismoTono(base, 0.4);
    expect(Math.abs(tonoHsl(o) - tonoHsl(base))).toBeLessThanOrEqual(2);
    expect(luminanciaRelativa(o)).toBeLessThan(luminanciaRelativa(base));
  });
});

describe("decidirContraste (por ratio, no por umbral fijo)", () => {
  it("fondo oscuro: no cambia nada", () => {
    expect(decidirContraste(0.25, "#C8EE82")).toEqual({ nivel: "normal", color: "#C8EE82" });
  });
  it("(a) fondo medio-claro: conserva el acento y sube la sombra", () => {
    const d = decidirContraste(0.62, "#F2F56A");
    expect(d.nivel).toBe("fuerte");
    expect(d.color).toBe("#F2F56A");
  });
  it("(c) fondo muy claro: halo suave detrás de las letras; nunca blanco mientras el acento alcance", () => {
    const d = decidirContraste(0.78, "#F2F56A");
    expect(d.nivel).toBe("halo");
    expect(d.color).toBe("#F2F56A");
  });
  it("fondo casi blanco: una variante más oscura del MISMO tono (b), no blanco", () => {
    const d = decidirContraste(1, "#F2F56A");
    expect(d.nivel).toBe("fuerte");
    expect(d.color).not.toBe("#FFFFFF");
    expect(Math.abs(tonoHsl(d.color) - tonoHsl("#F2F56A"))).toBeLessThanOrEqual(3);
  });
  it("(c) blanco solo si ni el halo ni una variante del tono alcanzan el objetivo", () => {
    const d = decidirContraste(0.9, "#F2F56A", 9);
    expect(d).toEqual({ nivel: "halo", color: "#FFFFFF" });
  });
  it("(b) si una variante más oscura del MISMO tono alcanza, la usa antes del halo y nunca va a blanco", () => {
    const d = decidirContraste(0.95, "#3B82F6");
    expect(d.nivel).toBe("fuerte");
    expect(d.color).not.toBe("#3B82F6");
    expect(d.color).not.toBe("#FFFFFF");
    expect(Math.abs(tonoHsl(d.color) - tonoHsl("#3B82F6"))).toBeLessThanOrEqual(3);
    expect(luminanciaRelativa(d.color)).toBeLessThan(luminanciaRelativa("#3B82F6"));
  });
  it("el blanco es el último recurso: solo sale junto al halo, nunca antes", () => {
    for (let l = 0; l <= 1.0001; l += 0.05) {
      const d = decidirContraste(l, "#C8EE82");
      if (d.color === "#FFFFFF") expect(d.nivel).toBe("halo");
      if (d.nivel === "normal" || d.nivel === "fuerte") expect(d.color === "#C8EE82" || Math.abs(tonoHsl(d.color) - tonoHsl("#C8EE82")) <= 3).toBe(true);
    }
  });
  it("el objetivo se puede mover", () => {
    expect(objetivoRatio).toBe(3);
    expect(decidirContraste(0.62, "#F2F56A", 1.5).nivel).toBe("normal");
  });
});

describe("lumaDeSignalstats", () => {
  it("lee el primer YAVG (0–255) y lo lleva a 0–1", () => {
    expect(lumaDeSignalstats("frame:0 pts:0 pts_time:0\nlavfi.signalstats.YAVG=204\nframe:1\nlavfi.signalstats.YAVG=10\n")).toBeCloseTo(0.8, 3);
  });
  it("sin dato, null", () => {
    expect(lumaDeSignalstats("")).toBeNull();
    expect(lumaDeSignalstats("lavfi.signalstats.YAVG=nan")).toBeNull();
  });
});

describe("regionDeBloque", () => {
  it("es el rectángulo del texto: centrado en la zona de los gráficos y dentro del lienzo", () => {
    const r = regionDeBloque(clave("c", 1, 2), estilo);
    const z = estilo.graficos.gancho.zona;
    expect(r.y).toBeGreaterThanOrEqual(z.arribaPx);
    expect(r.y + r.h).toBeLessThanOrEqual(z.abajoPx);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(estilo.lienzo.ancho);
    expect(r.w % 2 === 0 && r.h % 2 === 0).toBe(true);
    expect(Math.abs(r.y + r.h / 2 - (z.arribaPx + z.abajoPx) / 2)).toBeLessThanOrEqual(2);
  });
});

describe("aplicarContrasteAFondo", () => {
  it("fondo oscuro: nada cambia; fondo medio: el acento se queda con sombra fuerte; la línea chica sigue blanca", async () => {
    const llamadas: number[] = [];
    const muestrear = async (t: number) => {
      llamadas.push(t);
      return t < 5 ? 0.62 : 0.2;
    };
    const p = plan([clave("clave-1", 3, 4), clave("clave-2", 8, 9)]);
    const r = await aplicarContrasteAFondo({ plan: p, estilo, muestrear });
    const [a, b] = r.plan.piezas as PalabrasClavePieza[];
    expect(a!.contraste).toBe("fuerte");
    expect(a!.lineas.map((l) => l.color)).toEqual(["#FFFFFF", "#C8EE82"]);
    expect(b!.contraste).toBeUndefined();
    expect(b!.lineas[1]!.color).toBe("#C8EE82");
    expect(llamadas).toEqual([3.5, 8.5]);
    expect(PalabrasClavePiezaSchema.safeParse(a).success).toBe(true);
  });
  it("fondo muy claro: halo, acento intacto si alcanza", async () => {
    const r = await aplicarContrasteAFondo({ plan: plan([clave("clave-1", 3, 4, "#F2F56A")]), estilo, muestrear: async () => 0.78 });
    const a = r.plan.piezas[0] as PalabrasClavePieza;
    expect(a.contraste).toBe("halo");
    expect(a.lineas[1]!.color).toBe("#F2F56A");
    expect(r.avisos.join(" ")).toMatch(/claro/);
  });
  it("un tramo de varios bloques sobre fondo medio NO se vuelve blanco (la jerarquía de acento se conserva)", async () => {
    const piezas = [1, 3, 5, 7, 9].map((t) => clave(`clave-${t}`, t, t + 1));
    const r = await aplicarContrasteAFondo({ plan: plan(piezas), estilo, muestrear: async () => 0.64 });
    for (const p of r.plan.piezas as PalabrasClavePieza[]) expect(p.lineas[1]!.color).toBe("#C8EE82");
  });
  it("si no se puede medir (null o error) el bloque queda como estaba, sin romper", async () => {
    const p = plan([clave("clave-1", 3, 4), clave("clave-2", 8, 9)]);
    let n = 0;
    const r = await aplicarContrasteAFondo({
      plan: p,
      estilo,
      muestrear: async () => {
        if (n++ === 0) return null;
        throw new Error("ffmpeg falló");
      },
    });
    expect(r.plan).toEqual(p);
  });
  it("no toca lo que no es una palabra clave y no muta el plan que recibe", async () => {
    const p = plan([clave("clave-1", 3, 4)]);
    const copia = structuredClone(p);
    await aplicarContrasteAFondo({ plan: p, estilo, muestrear: async () => 0.9 });
    expect(p).toEqual(copia);
  });
});

describe("subtítulos chicos sobre fondo claro", () => {
  const eventos = [
    { id: 0, texto: "un disponible en", palabras: [0], inicio: 1, fin: 2, fontPx: 50, clave: false },
    { id: 1, texto: "cocina", palabras: [1], inicio: 4, fin: 5, fontPx: 50, clave: false },
  ];
  it("la región es la franja del subtítulo, dentro del lienzo", () => {
    const r = regionDeSubtitulo(eventos[0]!, estilo);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(estilo.lienzo.ancho);
    expect(r.y).toBeGreaterThanOrEqual(estilo.subtitulos.zona.arribaPx);
    expect(r.y + r.h).toBeLessThanOrEqual(estilo.subtitulos.zona.abajoPx);
  });
  it("marca solo los que están sobre fondo brillante y mide uno por subtítulo, a mitad de su tiempo", async () => {
    const t: number[] = [];
    const r = await aplicarContrasteASubtitulos({ eventos, estilo, muestrear: async (x) => (t.push(x), x < 3 ? 0.85 : 0.2) });
    expect(r.ids).toEqual([0]);
    expect(t).toEqual([1.5, 4.5]);
  });
  it("sin medida o con error, no marca", async () => {
    const r = await aplicarContrasteASubtitulos({ eventos, estilo, muestrear: async () => { throw new Error("x"); } });
    expect(r.ids).toEqual([]);
  });
});

describe("palabrasClaveHtml con contraste", () => {
  const words = [{ i: 0, texto: "cocina", inicio: 3, fin: 3.4 }, { i: 1, texto: "integral", inicio: 3.4, fin: 4 }];
  it("fuerte: sombra más fuerte, sin fondo rectangular ni degradado", () => {
    const normal = palabrasClaveHtml(clave("c", 3, 4), { estilo, acento: "principal", words }).css.join("");
    const fuerte = palabrasClaveHtml({ ...clave("c", 3, 4), contraste: "fuerte" }, { estilo, acento: "principal", words }).css.join("");
    expect(fuerte).toContain("#g-c .kl{text-shadow");
    expect(fuerte).not.toContain("radial-gradient");
    expect(fuerte).not.toContain("background:");
    expect(normal).not.toContain("#g-c .kl{");
  });
  it("halo: sombra suave pegada a las letras (sin banda), más extensa que la fuerte", () => {
    const f = palabrasClaveHtml({ ...clave("c", 3, 4), contraste: "fuerte" }, { estilo, acento: "principal", words }).css.join("");
    const h = palabrasClaveHtml({ ...clave("c", 3, 4), contraste: "halo" }, { estilo, acento: "principal", words }).css.join("");
    expect(h).toContain("#g-c .kl{text-shadow");
    expect(h).not.toContain("radial-gradient");
    expect(h).not.toContain("background:");
    expect(h.length).toBeGreaterThan(f.length);
  });
});

describe("muestreoVigilado", () => {
  const r = { x: 0, y: 0, w: 2, h: 2 };
  it("una medida que se cuelga se corta por tiempo y cuenta como fallo", async () => {
    const v = muestreoVigilado(() => new Promise(() => {}), { timeoutMs: 20 });
    expect(await v.muestrear(1, r)).toBeNull();
    expect(v.estado()).toEqual({ total: 1, fallos: 1 });
  });
  it("un error o un null cuentan como fallo; una medida buena no", async () => {
    let n = 0;
    const v = muestreoVigilado(async () => { n++; if (n === 1) throw new Error("x"); return n === 2 ? null : 0.4; });
    expect(await v.muestrear(1, r)).toBeNull();
    expect(await v.muestrear(2, r)).toBeNull();
    expect(await v.muestrear(3, r)).toBe(0.4);
    expect(v.estado()).toEqual({ total: 3, fallos: 2 });
  });
  it("nunca hay más de 4 medidas a la vez", async () => {
    let vivas = 0;
    let maximo = 0;
    const v = muestreoVigilado(async () => { vivas++; maximo = Math.max(maximo, vivas); await new Promise((x) => setTimeout(x, 5)); vivas--; return 0.3; });
    await Promise.all(Array.from({ length: 20 }, (_, i) => v.muestrear(i, r)));
    expect(maximo).toBe(4);
  });
  it("los bloques y los subtítulos se miden en paralelo con el mismo límite", async () => {
    let vivas = 0;
    let maximo = 0;
    const v = muestreoVigilado(async () => { vivas++; maximo = Math.max(maximo, vivas); await new Promise((x) => setTimeout(x, 5)); vivas--; return 0.3; });
    await aplicarContrasteAFondo({ plan: plan(Array.from({ length: 10 }, (_, i) => clave(`c${i}`, i * 2, i * 2 + 1))), estilo, muestrear: v.muestrear });
    expect(maximo).toBeGreaterThan(1);
    expect(maximo).toBeLessThanOrEqual(4);
  });
});

describe("avisoDeMuestreo", () => {
  it("avisa una vez, en español, solo si falló más de la mitad", () => {
    expect(avisoDeMuestreo({ total: 10, fallos: 6 })).toMatch(/6 de 10/);
    expect(avisoDeMuestreo({ total: 10, fallos: 5 })).toBeNull();
    expect(avisoDeMuestreo({ total: 0, fallos: 0 })).toBeNull();
  });
});
