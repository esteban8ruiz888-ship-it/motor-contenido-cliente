import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  appendFallo,
  appendRonda,
  canReview,
  CriticoSchema,
  describeCritico,
  extractFrames,
  MAX_RONDAS_CRITICO,
  pickFrameTimes,
  PREGUNTAS_CRITICO,
  readRondas,
  REGLAS_BASE,
  REGLAS_CRITICO,
  reviewFrames,
  veredictoDe,
} from "../../src/edit/critic.ts";
import type { Critico } from "../../src/edit/critic.ts";
import { createFakeRunProcess } from "../../src/edit/fake-proc.ts";
import type { PiezaConcreta } from "../../src/edit/graphics-plan.ts";
import { ProcessError } from "../../src/edit/proc.ts";
import { InvalidOutputError } from "../../src/runner/errors.ts";

const hook = (inicio: number, fin: number, salida: "barrido" | "destello" = "destello"): PiezaConcreta => ({
  pieza: {
    id: "gancho",
    tipo: "gancho-apilado",
    capa: "delante",
    opciones: [{ lineas: [{ i: 0, texto: "CASA", chica: false, px: 150 }], inicio, fin, salida }],
  },
  opcion: 0,
  ventana: { inicio, fin: salida === "destello" ? fin + 0.125 : fin },
  cubre: [0],
});
const fig = (n: number, inicio: number, fin: number): PiezaConcreta => ({
  pieza: {
    id: `cifra-${n}`,
    tipo: "cifra-gigante",
    capa: "delante",
    palabras: [n],
    valor: "350",
    unidad: { texto: "MILLONES", palabras: [n + 1] },
    px: 300,
    unidadPx: 60,
    inicio,
    fin,
  },
  opcion: 0,
  ventana: { inicio, fin },
  cubre: [n, n + 1],
});

const inside = (t: number, a: number, b: number) => t >= a && t < b;

describe("pickFrameTimes", () => {
  const DUR = 11.58;
  const plan = [hook(1.1, 3.2), fig(29, 6, 7.5), fig(40, 9.6, 10.8)];

  it("gives 6–9 sorted unique times inside the video, covering entrance, settled, exit and a control", () => {
    const ts = pickFrameTimes(plan, DUR);
    expect(ts.length).toBeGreaterThanOrEqual(6);
    expect(ts.length).toBeLessThanOrEqual(9);
    expect([...ts].sort((a, b) => a - b)).toEqual(ts);
    expect(new Set(ts).size).toBe(ts.length);
    for (const t of ts) expect(t >= 0 && t <= DUR - 0.05).toBe(true);
    // mid-entrance of the first hook word (inicio + popS/2)
    expect(ts.some((t) => inside(t, 1.1, 1.1 + 0.2))).toBe(true);
    // settled and before the exit, for the figures
    expect(ts.some((t) => Math.abs(t - (6 + 0.2 + 0.1)) < 0.01)).toBe(true);
    expect(ts.some((t) => Math.abs(t - (10.8 - 0.1)) < 0.01)).toBe(true);
    // one frame with no graphic at all
    expect(ts.some((t) => !plan.some((c) => inside(t, c.ventana.inicio, c.ventana.fin)))).toBe(true);
  });

  it("uses the hook's last word to find the settled moment when words are given", () => {
    const words = [{ i: 0, texto: "casa", inicio: 2.0, fin: 2.4 }];
    const ts = pickFrameTimes([hook(1.1, 3.2)], DUR, undefined, { words: words as never, popS: 0.2, adelantoS: 0.03 });
    expect(ts).toContain(2.22);
  });

  it("gives 6 evenly spaced times when there are no graphics", () => {
    const ts = pickFrameTimes([], 7);
    expect(ts).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("never gives more than 9 times", () => {
    const many = [hook(0.5, 2.5), fig(10, 3, 4), fig(20, 4.5, 5.5), fig(30, 6, 7), fig(40, 8, 9)];
    const ts = pickFrameTimes(many, DUR);
    expect(ts.length).toBe(9);
  });

  it("pads a small plan to 6", () => {
    const ts = pickFrameTimes([fig(5, 3, 4)], 12);
    expect(ts.length).toBe(6);
    expect(new Set(ts).size).toBe(6);
  });
});

describe("extractFrames", () => {
  it("calls ffmpeg once per frame then once for the contact sheet", async () => {
    const dir = mkdtempSync(join(tmpdir(), "critico-"));
    const out = join(dir, "critico");
    const fake = createFakeRunProcess(() => {});
    const r = await extractFrames({ run: fake.run, ffmpegBin: "/bin/ffmpeg", video: "/v/graficado.mp4", outDir: out, tiempos: [0.5, 2.25] });
    expect(existsSync(out)).toBe(true);
    expect(fake.calls.map((c) => c.cmd)).toEqual(["/bin/ffmpeg", "/bin/ffmpeg", "/bin/ffmpeg"]);
    expect(fake.calls[0]!.args).toEqual([
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      "-ss", "0.500", "-i", "/v/graficado.mp4",
      "-frames:v", "1", "-vf", "scale=540:-2", "-q:v", "4",
      join(out, "cuadro-1.jpg"),
    ]);
    expect(fake.calls[1]!.args).toContain("2.250");
    expect(fake.calls[1]!.args.at(-1)).toBe(join(out, "cuadro-2.jpg"));
    expect(fake.calls[2]!.args).toEqual([
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      "-i", join(out, "cuadro-1.jpg"), "-i", join(out, "cuadro-2.jpg"),
      "-filter_complex", "concat=n=2:v=1:a=0,tile=3x3",
      "-frames:v", "1", "-q:v", "4",
      join(out, "hoja.jpg"),
    ]);
    expect(r).toEqual({
      cuadros: [
        { n: 1, t: 0.5, archivo: join(out, "cuadro-1.jpg") },
        { n: 2, t: 2.25, archivo: join(out, "cuadro-2.jpg") },
      ],
      hoja: join(out, "hoja.jpg"),
    });
  });

  it("honours a custom width and rejects with the program's message", async () => {
    const dir = mkdtempSync(join(tmpdir(), "critico-"));
    const ok = createFakeRunProcess(() => {});
    await extractFrames({ run: ok.run, ffmpegBin: "ffmpeg", video: "v.mp4", outDir: dir, tiempos: [1], ancho: 360 });
    expect(ok.calls[0]!.args).toContain("scale=360:-2");
    const bad = createFakeRunProcess(() => {
      throw new ProcessError("ffmpeg no pudo leer el video");
    });
    await expect(extractFrames({ run: bad.run, ffmpegBin: "ffmpeg", video: "v.mp4", outDir: dir, tiempos: [1] })).rejects.toThrow(
      "ffmpeg no pudo leer el video",
    );
  });
});

describe("reviewFrames", () => {
  const cuadros = [
    { n: 1, t: 1.2, jpg: Buffer.from("uno") },
    { n: 2, t: 2.4, jpg: Buffer.from("dos") },
  ];
  const answer: Critico = { cuadros: [{ n: 1, problemas: [] }], sugerencias: [] };
  const fakeRunner = (value: unknown = answer) => {
    const calls: any[] = [];
    return {
      calls,
      runner: {
        runJson: async (a: any) => {
          calls.push(a);
          const parsed = a.schema.safeParse(value);
          if (!parsed.success) throw new InvalidOutputError("bad");
          return parsed.data;
        },
      },
    };
  };
  const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

  it("sends every frame as a JPEG, keyed by the plan and each image", async () => {
    const f = fakeRunner();
    const out = await reviewFrames({ runner: f.runner as never, cuadros, resumenPlan: "gancho de 4 palabras 1,1–3,2 s", planHuella: "PH" });
    expect(out).toEqual(answer);
    const req = f.calls[0];
    expect(req.task).toBe("critico_graficos");
    expect(req.images).toEqual([
      { mediaType: "image/jpeg", base64: Buffer.from("uno").toString("base64") },
      { mediaType: "image/jpeg", base64: Buffer.from("dos").toString("base64") },
    ]);
    expect(req.cacheKeyParts).toEqual(["PH", sha(Buffer.from("uno")), sha(Buffer.from("dos"))]);
    for (const r of REGLAS_BASE) expect(req.prompt).toContain(PREGUNTAS_CRITICO[r]);
    expect(req.prompt).not.toContain(PREGUNTAS_CRITICO["detras-cara"]);
    expect(req.prompt).toContain("1,2 s");
    expect(req.prompt).toContain("2,4 s");
    expect(req.prompt).toContain("gancho de 4 palabras 1,1–3,2 s");
    expect(req.prompt.toLowerCase()).toContain("no apruebes");
    const g = fakeRunner();
    await reviewFrames({ runner: g.runner as never, cuadros: [cuadros[0]!, { ...cuadros[1]!, jpg: Buffer.from("otro") }], resumenPlan: "x", planHuella: "PH" });
    expect(g.calls[0].cacheKeyParts).not.toEqual(req.cacheKeyParts);
  });

  it("rejects an answer with a rule that does not exist", async () => {
    const f = fakeRunner({ cuadros: [{ n: 1, problemas: [{ regla: "tocar-cara", gravedad: "bloquea", detalle: "x" }] }] });
    await expect(reviewFrames({ runner: f.runner as never, cuadros, resumenPlan: "x", planHuella: "PH" })).rejects.toBeInstanceOf(InvalidOutputError);
  });
});

describe("veredictoDe and the schema", () => {
  it("only bloquea means corregir", () => {
    expect(REGLAS_BASE).toHaveLength(6);
    expect(REGLAS_CRITICO).toHaveLength(7);
    const base = (gravedad?: "bloquea" | "aviso"): Critico =>
      CriticoSchema.parse({ cuadros: [{ n: 1, problemas: gravedad ? [{ regla: "cara", gravedad, detalle: "d" }] : [] }] });
    expect(veredictoDe(base())).toBe("ok");
    expect(veredictoDe(base("aviso"))).toBe("ok");
    expect(veredictoDe(base("bloquea"))).toBe("corregir");
    expect(base().sugerencias).toEqual([]);
  });
});

describe("rounds", () => {
  const ronda = (planHuella: string) => ({ fecha: "2026-12-09T10:00:00.000Z", planHuella, veredicto: "ok" as const, cuadros: [], sugerencias: [] });

  it("allows up to 3 rounds", () => {
    expect(MAX_RONDAS_CRITICO).toBe(3);
    expect(canReview({ version: 1, rondas: [ronda("a"), ronda("b")] })).toBe(true);
    expect(canReview({ version: 1, rondas: [ronda("a"), ronda("b"), ronda("c")] })).toBe(false);
  });

  it("appends without losing earlier rounds and leaves no temp file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rondas-"));
    expect(readRondas(dir)).toEqual({ version: 1, rondas: [] });
    await appendRonda(dir, ronda("a"));
    await appendRonda(dir, ronda("b"));
    expect(readRondas(dir).rondas.map((r) => r.planHuella)).toEqual(["a", "b"]);
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("solo cuentan las revisiones hechas: un «sin-revisar» viejo no gasta ronda", () => {
    const fallida = { ...ronda("x"), veredicto: "sin-revisar" as const };
    expect(canReview({ version: 1, rondas: [fallida, fallida, fallida, ronda("a"), ronda("b")] })).toBe(true);
  });

  it("los fallos se guardan aparte y no gastan rondas", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rondas-"));
    await appendFallo(dir, { fecha: "2026-12-09T10:00:00.000Z", planHuella: "a", motivo: "Claude no respondió" });
    await appendRonda(dir, ronda("a"));
    const r = readRondas(dir);
    expect(r.rondas.map((x) => x.planHuella)).toEqual(["a"]);
    expect(r.fallos).toEqual([{ fecha: "2026-12-09T10:00:00.000Z", planHuella: "a", motivo: "Claude no respondió" }]);
    expect(canReview(r)).toBe(true);
  });

  it("treats a corrupt file as no rounds", () => {
    const dir = mkdtempSync(join(tmpdir(), "rondas-"));
    writeFileSync(join(dir, "critico-graficos.json"), "{nope");
    expect(readRondas(dir)).toEqual({ version: 1, rondas: [] });
    expect(readFileSync(join(dir, "critico-graficos.json"), "utf8")).toBe("{nope");
  });
});

describe("describeCritico", () => {
  it("lists blockers first, with the frame's second", () => {
    const c: Critico = {
      cuadros: [
        { n: 1, problemas: [{ regla: "logos", gravedad: "aviso", detalle: "se ve una marca" }] },
        { n: 3, problemas: [{ regla: "cara", gravedad: "bloquea", detalle: "la cifra tapa la boca" }] },
      ],
      sugerencias: ["Sube la cifra"],
    };
    const lines = describeCritico(c, [0.5, 1.2, 2.4]);
    expect(lines[0]).toContain("Cuadro 3 (2,4 s)");
    expect(lines[0]).toContain("la cifra tapa la boca");
    expect(lines[1]).toContain("Cuadro 1 (0,5 s)");
    expect(lines.some((l) => l.includes("Sube la cifra"))).toBe(true);
  });
});

describe("palabra detrás de la cabeza en el crítico", () => {
  const detras = (inicio: number, fin: number): PiezaConcreta => ({
    pieza: { id: "detras-1", tipo: "palabra-detras", capa: "detras", palabras: [9], texto: "NOCHE", px: 200, inicio, fin },
    opcion: 0,
    ventana: { inicio, fin },
    cubre: [9],
  });
  const DUR = 12;
  const cuadros = [
    { n: 1, t: 1.2, jpg: Buffer.from("a") },
    { n: 2, t: 2.4, jpg: Buffer.from("b") },
  ];
  const runnerWith = (value: unknown) => {
    const calls: any[] = [];
    return { calls, runner: { runJson: async (a: any) => (calls.push(a), a.schema.parse(value)) } };
  };

  it("la pregunta nueva existe y el esquema sigue rechazando reglas desconocidas", () => {
    expect(REGLAS_CRITICO).toContain("detras-cara");
    expect(PREGUNTAS_CRITICO["detras-cara"]).toBe("¿La palabra de detrás se lee entera a los dos lados de la cabeza, y la cabeza queda por delante sin que el texto la toque?");
    expect(CriticoSchema.safeParse({ cuadros: [{ n: 1, problemas: [{ regla: "detras", gravedad: "aviso", detalle: "x" }] }] }).success).toBe(false);
  });
  it("el cuadro del medio de la palabra entra, con el tope de 9 y la separación mínima", () => {
    const many = [hook(0.2, 2), detras(6.1, 7.9), fig(1, 2.5, 3.5), fig(3, 4, 5), fig(5, 8.5, 9.5), fig(7, 10, 11)];
    const ts = pickFrameTimes(many, DUR);
    expect(ts).toContain(7);
    expect(ts.length).toBeLessThanOrEqual(9);
    expect([...ts].sort((a, b) => a - b)).toEqual(ts);
    for (let k = 1; k < ts.length; k++) expect(ts[k]! - ts[k - 1]!).toBeGreaterThanOrEqual(0.04);
  });
  it("sin palabra detrás, los cuadros son los de siempre", () => {
    const plan = [hook(0.2, 2), fig(1, 4, 5)];
    expect(pickFrameTimes(plan, DUR)).toEqual(pickFrameTimes(plan, DUR));
    expect(pickFrameTimes(plan, DUR)).toEqual([0.3, 0.5, 1.1, 1.55, 1.9, 4.3, 4.5, 4.9, 8.5]);
  });
  it("sin palabra detrás el prompt es idéntico al de antes; con ella agrega la pregunta", async () => {
    const f = runnerWith({ cuadros: [{ n: 1, problemas: [] }] });
    await reviewFrames({ runner: f.runner as never, cuadros, resumenPlan: "gancho de 4 palabras 1,1–3,2 s", planHuella: "PH" });
    expect(f.calls[0].prompt).toBe(readFileSync("test/edit/golden/critico-prompt.txt", "utf8"));
    const g = runnerWith({ cuadros: [{ n: 1, problemas: [] }] });
    await reviewFrames({ runner: g.runner as never, cuadros, resumenPlan: "x", planHuella: "PH", detras: true });
    expect(g.calls[0].prompt).toContain(`- detras-cara: ${PREGUNTAS_CRITICO["detras-cara"]}`);
    expect(g.calls[0].prompt).toContain("estas siete preguntas");
  });
  it("detras-cara que bloquea pide corregir; como aviso, no", () => {
    const c = (gravedad: "bloquea" | "aviso"): Critico => ({ cuadros: [{ n: 1, problemas: [{ regla: "detras-cara", gravedad, detalle: "la palabra toca la cabeza" }] }], sugerencias: [] });
    expect(veredictoDe(c("bloquea"))).toBe("corregir");
    expect(veredictoDe(c("aviso"))).toBe("ok");
    expect(describeCritico(c("bloquea"), [1])[0]).toMatch(/palabra detrás de la cabeza/);
  });
});
