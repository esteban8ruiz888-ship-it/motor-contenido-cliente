import { describe, expect, it } from "vitest";
import type { Apoyo } from "../../src/edit/apoyo-plan.ts";
import { buildSegmentoArgs, fronteras, planearSegmentos } from "../../src/edit/apoyo-render.ts";
import type { InfoApoyo } from "../../src/edit/apoyo-render.ts";
import { DEFAULT_ESTILO, parseEstilo } from "../../src/edit/style.ts";
import { WHOOSH_ADELANTO_S, eventosDeTransicion, filtroTransicion, sigmasDeBarrido } from "../../src/edit/transiciones.ts";

const ap = (ini: number, fin: number, archivo: string, desde: number): Apoyo => ({ ini, fin, archivo, desde });
const TRES = [ap(2.0, 4.0, "/t/A.MP4", 0), ap(4.0, 6.5, "/t/B.MP4", 1), ap(9.0, 10.0, "/t/A.MP4", 3)];
const INFO: Record<string, InfoApoyo> = {
  "/t/A.MP4": { duracionS: 10, rotacion: 0, ancho: 1920, alto: 1080 },
  "/t/B.MP4": { duracionS: 10, rotacion: 0, ancho: 1920, alto: 1080 },
};
const FPS = 30;

describe("sigmasDeBarrido", () => {
  const s = sigmasDeBarrido(30);
  it("60/25/8 al entrar y 25/60 al salir, nítido en medio", () => {
    expect(s.slice(0, 4)).toEqual([60, 25, 8, 0]);
    expect(s.slice(-3)).toEqual([0, 25, 60]);
  });
  it("nunca un cuadro nítido entre dos borrosos: baja y luego sube, sin picos intermedios", () => {
    const n = s.length;
    const primerNitido = s.findIndex((v) => v === 0);
    const ultimoNitido = n - 1 - [...s].reverse().findIndex((v) => v === 0);
    for (let k = 1; k < primerNitido; k++) expect(s[k]).toBeLessThan(s[k - 1]!);
    for (let k = ultimoNitido + 1; k < n - 1; k++) expect(s[k]).toBeLessThan(s[k + 1]!);
    expect(s.slice(primerNitido, ultimoNitido + 1).every((v) => v === 0)).toBe(true);
  });
});

describe("barrido en tramos cortos", () => {
  const dims = (cuadros: number) => ({ ancho: 1080, alto: 1920, cuadros, cx: 135, dir: 1 as const });
  it("con menos de 6 cuadros no hay barrido: sin desenfoque y x igual al corte", () => {
    for (const n of [3, 4, 5]) {
      expect(sigmasDeBarrido(n)).toEqual(Array(n).fill(0));
      const f = filtroTransicion("barrido", dims(n));
      expect(f.despues).toBe("");
      expect(f.x).toBe(filtroTransicion("corte", dims(n)).x);
    }
  });
  it("con 6 cuadros la entrada y la salida no se pisan y cada cuadro tiene un solo desenfoque", () => {
    expect(sigmasDeBarrido(6)).toEqual([60, 25, 8, 0, 25, 60]);
    const f = filtroTransicion("barrido", dims(6));
    expect(f.despues).toContain("enable='eq(n\\,0)+gte(n\\,5)'");
    expect(f.despues).toContain("enable='eq(n\\,1)+eq(n\\,4)'");
    expect(f.despues).toContain("enable='eq(n\\,2)'");
  });
});

describe("filtroTransicion", () => {
  const dims = { ancho: 1080, alto: 1920, cuadros: 60, cx: 135, dir: 1 as const };
  it("barrido: x con desplazamiento de 3 cuadros de entrada y 2 de salida, contado con n, y los tres gblur", () => {
    const f = filtroTransicion("barrido", dims);
    expect(f.x).toBe("135+1*(135*max(0\\,1-n/3)-30*n/60-135*max(0\\,(n-57)/2))");
    expect(f.x).not.toMatch(/\bt\b/);
    expect(f.despues).toContain("gblur=sigma=60:sigmaV=0.01:enable='eq(n\\,0)+gte(n\\,59)'");
    expect(f.despues).toContain("gblur=sigma=25:sigmaV=0.01:enable='eq(n\\,1)+eq(n\\,58)'");
    expect(f.despues).toContain("gblur=sigma=8:sigmaV=0.01:enable='eq(n\\,2)'");
  });
  it("la dirección alterna el signo", () => {
    expect(filtroTransicion("barrido", { ...dims, dir: -1 }).x).toMatch(/^135\+-1\*\(/);
  });
  it("corte no añade nada; la deriva sigue igual", () => {
    const f = filtroTransicion("corte", dims);
    expect(f.x).toBe("135+1*(-30*n/60)");
    expect(f.despues).toBe("");
  });
  it("zoom: escala 1,3 a 1 en 6 cuadros con eval=frame", () => {
    const f = filtroTransicion("zoom", dims);
    expect(f.x).toBe("135+1*(-30*n/60)");
    expect(f.despues).toContain("1+0.3*max(0\\,1-n/6)");
    expect(f.despues).toContain("eval=frame");
    expect(f.despues).toContain("crop=1080:1920");
  });
  it("fundido: 8 cuadros", () => {
    const f = filtroTransicion("fundido", dims);
    expect(f.despues).toBe("fade=t=in:start_frame=0:nb_frames=8,");
  });
});

describe("planearSegmentos con transición", () => {
  const segs = planearSegmentos({ apoyos: TRES, duracionS: 12, fps: FPS, transicion: "barrido" });
  it("la persona siempre entra y sale en corte seco", () => {
    for (const s of segs.filter((x) => x.tipo === "persona")) {
      expect(s.entra).toBe("corte");
      expect(s.sale).toBe("corte");
    }
  });
  it("el apoyo entra con el tipo elegido, venga de la persona o de otro apoyo", () => {
    const apoyos = segs.filter((x) => x.tipo === "apoyo");
    expect(apoyos).toHaveLength(3);
    expect(apoyos.every((s) => s.entra === "barrido")).toBe(true);
  });
  it("por omisión todo es corte", () => {
    expect(planearSegmentos({ apoyos: TRES, duracionS: 12, fps: FPS }).every((s) => s.entra === "corte" && s.sale === "corte")).toBe(true);
  });
  it("la dirección alterna entre apoyos consecutivos", () => {
    const x = (k: number) => {
      const args = buildSegmentoArgs({ segmento: segs[k]!, cortado: "/c.mp4", info: INFO, estilo: DEFAULT_ESTILO, salida: "/o.mp4" });
      return args[args.indexOf("-vf") + 1]!;
    };
    const apoyoIdx = segs.flatMap((s, k) => (s.tipo === "apoyo" ? [k] : []));
    expect(x(apoyoIdx[0]!)).toMatch(/\+1\*\(/);
    expect(x(apoyoIdx[1]!)).toMatch(/\+-1\*\(/);
  });
});

describe("eventos whoosh", () => {
  const segs = planearSegmentos({ apoyos: TRES, duracionS: 12, fps: FPS, transicion: "barrido" });
  const fr = fronteras(segs);
  it("solo en barrido y zoom, uno por entrada a un apoyo", () => {
    const e = eventosDeTransicion(fr, segs, FPS, "barrido");
    expect(e).toHaveLength(3);
    expect(e[0]).toMatchObject({ sonido: "whoosh", t: 2 });
    expect(e[0]!.inicioS).toBeCloseTo(2 - WHOOSH_ADELANTO_S, 6);
    expect(eventosDeTransicion(fr, segs, FPS, "zoom")).toHaveLength(3);
    expect(eventosDeTransicion(fr, segs, FPS, "corte")).toEqual([]);
    expect(eventosDeTransicion(fr, segs, FPS, "fundido")).toEqual([]);
  });
  it("la vuelta a la persona no suena", () => {
    expect(eventosDeTransicion(fr, segs, FPS, "barrido").map((e) => e.t)).toEqual([2, 4, 9]);
  });
});

describe("estilo transiciones", () => {
  it("por omisión es barrido", () => {
    expect(DEFAULT_ESTILO.transiciones.tipo).toBe("barrido");
  });
  it("rechaza un tipo desconocido", () => {
    expect(() => parseEstilo({ ...DEFAULT_ESTILO, transiciones: { tipo: "cubo" } })).toThrow(/transiciones/);
  });
});
