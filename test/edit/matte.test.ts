import { describe, expect, it } from "vitest";
import {
  MateFileSchema,
  buildEncodeMateArgs,
  buildExtractFramesArgs,
  buildMateFilter,
  buildPreviewArgs,
  buildSampleRowsArgs,
  buildVideoFactsArgs,
  headBoxes,
  parseVideoFacts,
  rowsFromRaw,
  validateMate,
  type MateFile,
} from "../../src/edit/matte.ts";
import { DEFAULT_ESTILO, RECORTE_DEFECTO, huellaRecorte } from "../../src/edit/style.ts";

const Q = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];

describe("buildExtractFramesArgs", () => {
  it("saca cada cuadro a 540x960 en JPEG", () => {
    expect(buildExtractFramesArgs({ video: "/a/cortado.mp4", framesDir: "/a/recorte-tmp/frames", fps: 30, ancho: 1080, alto: 1920 })).toEqual([
      ...Q,
      "-i",
      "/a/cortado.mp4",
      "-vf",
      "scale=540:960",
      "-fps_mode",
      "passthrough",
      "-q:v",
      "2",
      "/a/recorte-tmp/frames/f-%06d.jpg",
    ]);
  });
  it("respeta la proporción y deja tamaños pares", () => {
    const args = buildExtractFramesArgs({ video: "v", framesDir: "f", fps: 30, ancho: 1080, alto: 1350 });
    expect(args[args.indexOf("-vf") + 1]).toBe("scale=540:676");
  });
  it("una ruta con espacios sigue siendo un solo argumento", () => {
    const args = buildExtractFramesArgs({ video: "/mis videos/cortado.mp4", framesDir: "/x y/f", fps: 30, ancho: 1080, alto: 1920 });
    expect(args).toContain("/mis videos/cortado.mp4");
    expect(args).toContain("/x y/f/f-%06d.jpg");
  });
});

describe("buildMateFilter", () => {
  const size = { ancho: 1080, alto: 1920 };
  it("por defecto: escala, suaviza 3 cuadros, encoge 1 px y difumina el borde", () => {
    expect(buildMateFilter(RECORTE_DEFECTO, size)).toBe("scale=1080:1920:flags=lanczos,format=gray,tpad=stop_mode=clone:stop=1,tmix=frames=3:weights='1 2 1',trim=start_frame=1,setpts=PTS-STARTPTS,erosion,gblur=sigma=2,format=gray");
  });
  // tmix averages frame n with the frames BEFORE it, so the matte would trail the person. Padding the tail with h copies
  // of the last mask and dropping the first h outputs (h = (N-1)/2) centres the window: frame n of the matte is the
  // average of masks n-h … n+h, and the count stays the same.
  it.each([3, 5, 7])("con %i cuadros la ventana queda centrada y no cambia la cuenta", (n) => {
    const h = (n - 1) / 2;
    const f = buildMateFilter({ ...RECORTE_DEFECTO, suavizadoCuadros: n }, size);
    const pad = Number(/tpad=stop_mode=clone:stop=(\d+),tmix/.exec(f)?.[1]);
    const drop = Number(/tmix=[^,]*,trim=start_frame=(\d+),setpts=PTS-STARTPTS/.exec(f)?.[1]);
    expect(pad).toBe(h);
    expect(drop).toBe(h);
    const masks = 60;
    // Frames that come out: masks + pad - drop.
    expect(masks + pad - drop).toBe(masks);
    // tmix output k covers inputs k-(n-1)…k; matte frame j is tmix output j+drop.
    for (const j of [0, 10, 59]) {
      const k = j + drop;
      expect([k - (n - 1), k]).toEqual([j - h, j + h]);
    }
  });
  it("sin suavizado, sin erosión ni borde no deja trozos vacíos", () => {
    expect(buildMateFilter({ ...RECORTE_DEFECTO, suavizadoCuadros: 1, erosionPx: 0, bordeSuavePx: 0 }, size)).toBe("scale=1080:1920:flags=lanczos,format=gray,format=gray");
  });
  it("5 cuadros usa pesos triangulares y la erosión se repite", () => {
    const f = buildMateFilter({ ...RECORTE_DEFECTO, suavizadoCuadros: 5, erosionPx: 2 }, size);
    expect(f).toContain("tmix=frames=5:weights='1 2 3 2 1'");
    expect(f).toContain("erosion,erosion,gblur");
    expect(f).not.toMatch(/,,|^,|,$/);
    expect(f).toContain("tpad=stop_mode=clone:stop=2,tmix");
  });
});

describe("buildEncodeMateArgs", () => {
  it("cierra la cuenta en el número exacto de cuadros", () => {
    expect(buildEncodeMateArgs({ masksDir: "/m", out: "/o/mate.mp4.tmp", fps: 30, filter: "F", frames: 60, masks: 60 })).toEqual([
      ...Q,
      "-framerate",
      "30",
      "-i",
      "/m/m-%06d.png",
      "-vf",
      "F",
      "-frames:v",
      "60",
      "-c:v",
      "libx264",
      "-crf",
      "14",
      "-pix_fmt",
      "yuv420p",
      "-preset",
      "veryfast",
      "-movflags",
      "+faststart",
      "-f",
      "mp4",
      "/o/mate.mp4.tmp",
    ]);
  });
  it("si faltan máscaras repite la última con tpad, solo entonces", () => {
    const args = buildEncodeMateArgs({ masksDir: "/m", out: "o", fps: 30, filter: "F", frames: 60, masks: 57 });
    expect(args[args.indexOf("-vf") + 1]).toBe("tpad=stop_mode=clone:stop=3,F");
    expect(args[args.indexOf("-frames:v") + 1]).toBe("60");
  });
});

describe("buildPreviewArgs", () => {
  it("pone a la persona sobre un color plano y copia el audio", () => {
    const args = buildPreviewArgs({ video: "/v c.mp4", mate: "/m.mp4", out: "/o.mp4.tmp", color: "#FF00FF" });
    expect(args.slice(0, 9)).toEqual([...Q, "-i", "/v c.mp4", "-i", "/m.mp4"]);
    const g = args[args.indexOf("-filter_complex") + 1]!;
    expect(g).toContain("color=0xFF00FF");
    expect(g).toContain("alphamerge");
    expect(args).toEqual(expect.arrayContaining(["-map", "[v]", "0:a?", "-c:a", "copy", "-crf", "20"]));
    expect(args.at(-1)).toBe("/o.mp4.tmp");
  });
});

describe("headBoxes", () => {
  it("una elipse da la caja esperada (±1 %)", () => {
    const W = 100;
    const H = 200;
    const filas: Uint8Array[] = [];
    for (let y = 0; y < H; y++) {
      const row = new Uint8Array(W);
      for (let x = 0; x < W; x++) {
        const dx = ((x + 0.5) / W - 0.5) / 0.2;
        const dy = ((y + 0.5) / H - 0.6) / 0.4;
        row[x] = dx * dx + dy * dy <= 1 ? 255 : 0;
      }
      filas.push(row);
    }
    const [b] = headBoxes([{ t: 0, filas }]);
    expect(b!.t).toBe(0);
    expect(b!.y0).toBeCloseTo(0.2, 1);
    expect(Math.abs(b!.y0 - 0.2)).toBeLessThan(0.01);
    expect(Math.abs(b!.y1 - 0.42)).toBeLessThan(0.01);
    expect(Math.abs(b!.x0 - 0.3214)).toBeLessThan(0.01);
    expect(Math.abs(b!.x1 - 0.6786)).toBeLessThan(0.01);
  });
  it("un segundo sin persona no da caja", () => {
    expect(headBoxes([{ t: 3, filas: [new Uint8Array(4), new Uint8Array(4)] }])).toEqual([]);
  });
});

describe("validateMate", () => {
  const huellaCortado = "abc";
  const mate: MateFile = {
    version: 1,
    motor: "vision",
    calidad: "equilibrada",
    cuadros: 60,
    fps: 30,
    ancho: 1080,
    alto: 1920,
    huellaCortado,
    huellaRecorte: huellaRecorte(DEFAULT_ESTILO),
    cabezas: [],
  };
  const v = { cuadros: 60, fps: 30, ancho: 1080, alto: 1920, huellaCortado };
  it("cumple cuando todo coincide", () => {
    expect(validateMate(mate, v, DEFAULT_ESTILO)).toEqual({ ok: true, errores: [] });
  });
  it("rechaza un cuadro menos, otro fps, otro tamaño y otra huella", () => {
    expect(validateMate({ ...mate, cuadros: 59 }, v, DEFAULT_ESTILO).errores.join()).toMatch(/59 cuadros y el video 60/);
    expect(validateMate({ ...mate, fps: 25 }, v, DEFAULT_ESTILO).ok).toBe(false);
    expect(validateMate({ ...mate, ancho: 540 }, v, DEFAULT_ESTILO).ok).toBe(false);
    expect(validateMate(mate, { ...v, huellaCortado: "otro" }, DEFAULT_ESTILO).errores.join()).toMatch(/video cortado cambió/);
    const calidad = { ...DEFAULT_ESTILO, recorte: { ...RECORTE_DEFECTO, calidad: "precisa" as const } };
    expect(validateMate(mate, v, calidad).errores.join()).toMatch(/estilo del recorte cambió/);
  });
});

describe("MateFileSchema", () => {
  it("rechaza una caja con x0 mayor que x1", () => {
    const base = { version: 1, motor: "vision", calidad: "rapida", cuadros: 1, fps: 30, ancho: 2, alto: 2, huellaCortado: "a", huellaRecorte: "b" };
    expect(MateFileSchema.safeParse({ ...base, cabezas: [{ t: 0, x0: 0.6, x1: 0.4, y0: 0, y1: 0.2 }] }).success).toBe(false);
    expect(MateFileSchema.safeParse({ ...base, cabezas: [{ t: 0, x0: 0.4, x1: 0.6, y0: 0, y1: 0.2 }] }).success).toBe(true);
    expect(MateFileSchema.safeParse({ ...base, motor: "rvm", cabezas: [] }).success).toBe(false);
  });
});

describe("datos del video y muestras", () => {
  it("cuenta los cuadros con ffprobe y los lee", () => {
    expect(buildVideoFactsArgs("/a b.mp4")).toContain("-count_packets");
    expect(buildVideoFactsArgs("/a b.mp4").at(-1)).toBe("/a b.mp4");
    expect(parseVideoFacts(JSON.stringify({ streams: [{ width: 1080, height: 1920, avg_frame_rate: "30000/1001", nb_read_packets: "60" }] }))).toEqual({ cuadros: 60, fps: 30000 / 1001, ancho: 1080, alto: 1920 });
    expect(() => parseVideoFacts("{}")).toThrow(/No pude leer/);
    expect(() => parseVideoFacts("no json")).toThrow(/No pude leer/);
  });
  it("las muestras son una por segundo, en gris crudo", () => {
    const args = buildSampleRowsArgs({ mate: "m.mp4", out: "s.raw" });
    expect(args[args.indexOf("-vf") + 1]).toBe("fps=1,scale=108:192,format=gray");
    const rows = rowsFromRaw(new Uint8Array(2 * 3 * 2 + 1), 3, 2);
    expect(rows).toHaveLength(2);
    expect(rows[1]!.t).toBe(1);
    expect(rows[1]!.filas[0]!.length).toBe(3);
  });
});
