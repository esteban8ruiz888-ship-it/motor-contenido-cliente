import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { describe, expect, it } from "vitest";
import type { Apoyo } from "../../src/edit/apoyo-plan.ts";
import { LOOK_COLOR, buildApoyoMuxArgs, buildSegmentoArgs, fronteras, planearSegmentos, renderApoyos } from "../../src/edit/apoyo-render.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";

const ap = (ini: number, fin: number, archivo: string, desde: number): Apoyo => ({ ini, fin, archivo, desde });
const TRES = [ap(2.0, 4.0, "/t/A.MP4", 0), ap(6.0, 8.5, "/t/B.MP4", 1), ap(10.0, 11.0, "/t/A.MP4", 3)];
const DUR = 14;
const FPS = 30;
const estilo = DEFAULT_ESTILO;

describe("planearSegmentos", () => {
  const segs = planearSegmentos({ apoyos: TRES, duracionS: DUR, fps: FPS });

  it("alterna persona y apoyo y cubre todos los cuadros sin huecos", () => {
    expect(segs.map((s) => s.tipo)).toEqual(["persona", "apoyo", "persona", "apoyo", "persona", "apoyo", "persona"]);
    let cuadro = 0;
    for (const s of segs) {
      expect(s.iniCuadro).toBe(cuadro);
      expect(s.cuadros).toBeGreaterThan(0);
      cuadro += s.cuadros;
    }
    expect(cuadro).toBe(DUR * FPS);
  });

  it("sin apoyos hay un solo segmento de persona", () => {
    expect(planearSegmentos({ apoyos: [], duracionS: 5, fps: 30 }).map((s) => s.tipo)).toEqual(["persona"]);
  });

  it("un apoyo al final no deja un segmento de persona vacío", () => {
    const s = planearSegmentos({ apoyos: [ap(3, 5, "/t/A.MP4", 0)], duracionS: 5, fps: 30 });
    expect(s.map((x) => x.tipo)).toEqual(["persona", "apoyo"]);
  });

  it("cada segmento lleva la transición de entrada y de salida (por ahora, corte seco) y hay una frontera por cambio", () => {
    expect(segs.every((s) => s.entra === "corte" && s.sale === "corte")).toBe(true);
    const f = fronteras(segs);
    expect(f).toHaveLength(6);
    expect(f[0]).toMatchObject({ cuadro: 60, de: 0, a: 1 });
    expect(f[1]).toMatchObject({ cuadro: 120, de: 1, a: 2 });
  });
});

describe("buildSegmentoArgs", () => {
  const segs = planearSegmentos({ apoyos: TRES, duracionS: DUR, fps: FPS });
  const info = {
    "/t/A.MP4": { duracionS: 10, rotacion: 270, ancho: 1080, alto: 1920 },
    "/t/B.MP4": { duracionS: 3.5, rotacion: 0, ancho: 1080, alto: 1920 },
    "/t/L.MP4": { duracionS: 7, rotacion: 0, ancho: 3840, alto: 2160 },
  };
  const args = (k: number) => buildSegmentoArgs({ segmento: segs[k]!, cortado: "/o/cortado.mp4", info, estilo, salida: `/tmp/s${k}.mp4` });
  const vf = (a: string[]) => a[a.indexOf("-vf") + 1]!;

  it("persona: recorta el tramo del video cortado, mismo color, sin audio", () => {
    const a = args(0);
    expect(a).toContain("/o/cortado.mp4");
    expect(a.slice(a.indexOf("-ss"), a.indexOf("-ss") + 2)).toEqual(["-ss", "0"]);
    expect(vf(a)).toContain("scale=1080:1920");
    expect(vf(a)).toContain(LOOK_COLOR);
    expect(a).toContain("-an");
    expect(a.at(-1)).toBe("/tmp/s0.mp4");
  });

  it("apoyo: gira según los metadatos, amplía 1,25x, recorta 1080x1920, aplica velocidad y el mismo color", () => {
    const a = args(1);
    const f = vf(a);
    expect(a).toContain("-noautorotate");
    expect(f.startsWith("transpose=1,")).toBe(true); // rotation 270 → transpose=1
    expect(f).toContain("scale=1350:2400");
    expect(f).toContain("crop=1080:1920:");
    expect(f).toContain(LOOK_COLOR);
    // 60 frames = 2 s, from 0 s of a 10 s file: the maximum speed 1.5 fits
    expect(f).toContain("setpts=(PTS-STARTPTS)/1.5000");
    expect(a.slice(a.indexOf("-ss"), a.indexOf("-ss") + 2)).toEqual(["-ss", "0"]);
    expect(a.slice(a.indexOf("-frames:v"), a.indexOf("-frames:v") + 2)).toEqual(["-frames:v", "60"]);
  });

  it("apoyo: sin giro no pone -noautorotate ni transpose; va más lento si el archivo no alcanza", () => {
    const a = args(3);
    expect(a).not.toContain("-noautorotate");
    expect(vf(a)).not.toContain("transpose");
    // 75 frames = 2.5 s from 1 s of a 3.5 s file: 2.5 s left → speed 1.0
    expect(vf(a)).toContain("setpts=(PTS-STARTPTS)/1.0000");
  });

  const seg = (infoL: Record<string, any>) => buildSegmentoArgs({ segmento: { ...(segs[1] as (typeof segs)[1] & { tipo: "apoyo" }), archivo: "/t/L.MP4" }, cortado: "/o/cortado.mp4", info: infoL, estilo, salida: "/tmp/l.mp4" });

  it("una toma horizontal sin metadatos de giro con cámara de lado «sí» se gira a vertical", () => {
    const l = seg({ ...info, "/t/L.MP4": { ...info["/t/L.MP4"], lado: "si" } });
    expect(l).toContain("-noautorotate");
    expect(vf(l).startsWith("transpose=1,")).toBe(true);
  });

  it("una toma horizontal sin metadatos con «no» o sin ajuste (auto) no se gira: se recorta al centro", () => {
    for (const lado of ["no", "auto", undefined]) {
      const l = seg({ ...info, "/t/L.MP4": { ...info["/t/L.MP4"], lado } });
      expect(l).not.toContain("-noautorotate");
      expect(vf(l)).not.toContain("transpose");
      expect(vf(l)).toContain("crop=");
    }
  });

  it("una rotación de 89° se lleva a un cuarto de vuelta y lleva -noautorotate", () => {
    const l = seg({ ...info, "/t/L.MP4": { duracionS: 7, rotacion: 89, ancho: 1080, alto: 1920 } });
    expect(l).toContain("-noautorotate");
    expect(vf(l).startsWith("transpose=2,")).toBe(true);
  });

  it("rellena cuadros al final antes de recortar, para que cada tramo dure exactamente sus cuadros", () => {
    for (const k of [0, 1, 3]) {
      const f = vf(args(k));
      expect(f).toContain("tpad=stop_mode=clone:stop_duration=0.5");
      expect(f.indexOf("tpad=")).toBeLessThan(f.indexOf("trim="));
    }
  });

  it("nunca arma un comando de shell: todo son argumentos sueltos", () => {
    for (let k = 0; k < segs.length; k++) expect(args(k).every((x) => typeof x === "string")).toBe(true);
  });

  it("tres apoyos dan tres comandos de apoyo y cuatro de persona", () => {
    const todos = segs.map((_, k) => args(k));
    expect(todos.filter((a) => a.includes("scale=1350:2400") || vf(a).includes("scale=1350:2400"))).toHaveLength(3);
    expect(todos).toHaveLength(7);
  });
});

describe("buildApoyoMuxArgs", () => {
  it("une los segmentos sin recodificar el video y trae el audio del cortado tal cual", () => {
    const a = buildApoyoMuxArgs({ lista: "/tmp/lista.txt", cortado: "/o/cortado.mp4", salida: "/o/apoyo.mp4" });
    expect(a).toEqual(expect.arrayContaining(["-f", "concat", "-safe", "0", "-i", "/tmp/lista.txt", "-i", "/o/cortado.mp4", "-c", "copy"]));
    expect(a).toEqual(expect.arrayContaining(["-map", "0:v", "-map", "1:a"]));
    expect(a.at(-1)).toBe("/o/apoyo.mp4");
  });
});

describe("renderApoyos", () => {
  it("la lista de segmentos lleva rutas absolutas aunque la carpeta temporal sea relativa (el concat las lee desde la carpeta de la lista)", async () => {
    let lista = "";
    const run = async (_cmd: string, args: string[]) => {
      const i = args.indexOf("concat");
      if (i >= 0) lista = readFileSync(args[args.indexOf("-i") + 1] as string, "utf8");
      return { stdout: "", stderr: "" };
    };
    const segmentos = planearSegmentos({ apoyos: TRES, duracionS: DUR, fps: FPS });
    const info = { "/t/A.MP4": { duracionS: 20, rotacion: 0, ancho: 1920, alto: 1080 }, "/t/B.MP4": { duracionS: 20, rotacion: 0, ancho: 1920, alto: 1080 } };
    await renderApoyos({ run, ffmpegBin: "ffmpeg", cortado: "/o/cortado.mp4", info, segmentos, estilo, salida: "/tmp/ap-test.mp4", tmpDir: "data/tmp/apoyo-test" }).catch(() => undefined);
    const rutas = lista.split("\n").filter(Boolean).map((l) => l.replace(/^file '/, "").replace(/'$/, ""));
    expect(rutas.length).toBeGreaterThan(0);
    for (const r of rutas) expect(isAbsolute(r)).toBe(true);
    expect(new Set(rutas).size).toBe(rutas.length);
  });
});
