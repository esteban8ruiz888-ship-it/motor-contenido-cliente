import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFakeRunProcess, type FakeCall } from "../../src/edit/fake-proc.ts";
import { MateFileSchema } from "../../src/edit/matte.ts";
import { MateInvalidError, ReopensLaterPassesError, approveMattePass, readMate, runMattePass, type MattePassDeps } from "../../src/edit/matte-pass.ts";
import { createFakeSegmenter, grayPng, maskName } from "../../src/edit/segmenter-fake.ts";
import type { Segmenter } from "../../src/edit/segmenter.ts";
import { IMPLEMENTED_PASSES, nextPass, readState, writeState } from "../../src/edit/state.ts";
import { DEFAULT_ESTILO, RECORTE_DEFECTO, type EstiloVideo } from "../../src/edit/style.ts";
import { stateWithCutsApproved } from "./helpers.ts";

const NOW = new Date("2026-12-09T10:00:00.000Z");
const W = (texto: string, inicio: number, fin: number) => ({ texto, inicio, fin });
const WORDS = [W("hola", 0.5, 1.0)];
const ON: EstiloVideo = { ...DEFAULT_ESTILO, recorte: { ...RECORTE_DEFECTO, activo: true } };

let root: string;
let dir: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "matte-pass-"));
  dir = join(root, "out", "g1");
  await stateWithCutsApproved(dir, WORDS);
});
afterEach(() => rm(root, { recursive: true, force: true }));

const probeOut = (frames: number) => JSON.stringify({ streams: [{ width: 1080, height: 1920, avg_frame_rate: "30/1", nb_read_packets: String(frames) }] });

function setup(o: { estilo?: EstiloVideo; segmenter?: ReturnType<typeof createFakeSegmenter>; videoFrames?: number; person?: boolean; writeFrames?: boolean } = {}) {
  let encoded = 0;
  let encodedMasks: Buffer[] = [];
  const fake = createFakeRunProcess((call: FakeCall) => {
    const a = call.args;
    if (call.cmd === "ffprobe") {
      const path = a.at(-1)!;
      return { stdout: probeOut(/(cortado|apoyo)\.mp4$/.test(path) ? (o.videoFrames ?? 60) : encoded), stderr: "" };
    }
    const out = a.at(-1)!;
    if (o.writeFrames && out.endsWith("f-%06d.jpg")) {
      for (let k = 1; k <= (o.videoFrames ?? 60); k++) writeFileSync(out.replace("%06d", String(k).padStart(6, "0")), "jpg");
    } else if (o.writeFrames && a.includes("libx264") && a.includes("-frames:v")) {
      const masksDir = dirname(a[a.indexOf("-i") + 1]!);
      encodedMasks = readdirSync(masksDir).sort().map((f) => readFileSync(join(masksDir, f)));
      encoded = Number(a[a.indexOf("-frames:v") + 1]);
      writeFileSync(out, "fake-mate");
    } else if (a.includes("-frames:v") && a.includes("libx264") && !a.includes("-filter_complex")) {
      encoded = Number(a[a.indexOf("-frames:v") + 1]);
      writeFileSync(out, "fake-mate");
    } else if (a.includes("rawvideo")) {
      // 2 samples of 108x192: a block of "person" in the middle when asked.
      const size = 108 * 192;
      const buf = Buffer.alloc(2 * size);
      if (o.person !== false) for (let k = 0; k < 2; k++) for (let y = 40; y < 192; y++) for (let x = 30; x < 78; x++) buf[k * size + y * 108 + x] = 255;
      writeFileSync(out, buf);
    } else if (a.includes("-filter_complex")) {
      writeFileSync(out, "fake-preview");
    }
  });
  const segmenter = o.segmenter ?? createFakeSegmenter({ id: "vision" });
  const deps: MattePassDeps = {
    config: { ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", outRoot: join(root, "out") },
    run: fake.run,
    segmenters: [segmenter],
    platform: "darwin",
    now: () => NOW,
    estilo: o.estilo ?? ON,
  };
  return { fake, deps, segmenter, masks: () => encodedMasks };
}

const kinds = (calls: FakeCall[]) =>
  calls.map((c) => {
    if (c.cmd === "ffprobe") return "probe";
    if (c.args.some((x) => x.endsWith("f-%06d.jpg"))) return "extract";
    if (c.args.includes("rawvideo")) return "sample";
    if (c.args.includes("-filter_complex")) return "preview";
    return "encode";
  });

describe("runMattePass", () => {
  it("estilo sin recorte: omitida, sin llamar a nada", async () => {
    const s = setup({ estilo: DEFAULT_ESTILO });
    const r = await runMattePass(s.deps, { scriptId: "g1" });
    expect(r).toEqual({ estado: "omitida", motivo: "estilo-sin-recorte", mensaje: "Este estilo no usa texto detrás de la cabeza." });
    expect(s.fake.calls).toEqual([]);
    expect(s.segmenter.calls).toEqual([]);
    const st = (await readState(dir))!;
    expect(st.pasadas[1]).toMatchObject({ estado: "omitida", avisos: ["Este estilo no usa texto detrás de la cabeza."] });
    expect(nextPass(st)).toBe(3);
  });
  it("estilo con recorte pero sin programa listo: omitida con el mensaje y el comando", async () => {
    const s = setup({ segmenter: createFakeSegmenter({ id: "vision", listo: false, falta: ["falta el compilador de Apple (swiftc)"] }) });
    const r = await runMattePass(s.deps, { scriptId: "g1" });
    expect(r.estado).toBe("omitida");
    if (r.estado !== "omitida") return;
    expect(r.motivo).toBe("sin-modelo");
    expect(r.comando).toBe("pnpm run recorte:preparar");
    expect(r.mensaje).toContain("Aún no está listo: falta el compilador de Apple (swiftc).");
    expect(s.fake.calls).toEqual([]);
    expect(s.segmenter.calls).toEqual([]);
    const st = (await readState(dir))!;
    expect(st.pasadas[1]!.estado).toBe("omitida");
    expect(nextPass(st)).toBe(3);
  });
  it("en Windows sin modelo confirmado: omitida, sin mandar a un comando que no lo arregla", async () => {
    const seg = createFakeSegmenter({ id: "onnx", listo: false, falta: ["falta confirmar el modelo de recorte"] });
    const unconfirmed = { ...seg, availability: async () => ({ ...(await seg.availability()), preparable: false }) };
    const s = setup({ segmenter: unconfirmed });
    const r = await runMattePass({ ...s.deps, platform: "win32" }, { scriptId: "g1" });
    expect(r).toEqual({ estado: "omitida", motivo: "sin-modelo", mensaje: "En Windows todavía no está disponible el recorte de la persona, así que el video sigue sin texto detrás de la cabeza." });
    expect(JSON.stringify(r)).not.toContain("recorte:preparar");
    expect(s.segmenter.calls).toEqual([]);
    expect(nextPass((await readState(dir))!)).toBe(3);
  });
  it("camino feliz: mate, ficha y vista previa; la carpeta temporal se borra", async () => {
    const s = setup();
    const r = await runMattePass(s.deps, { scriptId: "g1" });
    expect(r).toMatchObject({ estado: "validada", motor: "vision", cuadros: 60, archivos: ["mate.mp4", "mate.json", "vista-recorte.mp4"] });
    for (const f of ["mate.mp4", "mate.json", "vista-recorte.mp4"]) expect(existsSync(join(dir, f))).toBe(true);
    expect(existsSync(join(dir, "recorte-tmp"))).toBe(false);
    expect(existsSync(join(dir, "mate.mp4.tmp"))).toBe(false);
    expect(kinds(s.fake.calls)).toEqual(["probe", "extract", "encode", "probe", "sample", "preview"]);
    const mate = MateFileSchema.parse(JSON.parse(await readFile(join(dir, "mate.json"), "utf8")));
    expect(mate).toMatchObject({ motor: "vision", cuadros: 60, fps: 30, ancho: 1080, alto: 1920 });
    expect(mate.cabezas).toHaveLength(2);
    expect(s.segmenter.calls[0]).toMatchObject({ calidad: "equilibrada", total: 60 });
    expect((await readState(dir))!.pasadas[1]!.estado).toBe("validada");
  });
  describe("con tomas de apoyo aprobadas", () => {
    const apoyoAprobado = (spans: { ini: number; fin: number }[]) => {
      writeFileSync(join(dir, "apoyo.mp4"), "fake-apoyo");
      writeFileSync(join(dir, "apoyos.json"), JSON.stringify(spans.map((p) => ({ ...p, archivo: "t/b.mov", desde: 0 }))));
      writeFileSync(join(dir, "apoyo-estado.json"), JSON.stringify({ version: 1, estado: "aprobada", huella: "h", huellaEntradas: "e", archivos: ["apoyos.json", "apoyo.mp4"], avisos: [], actualizado: NOW.toISOString() }));
    };
    /** Records which frames the segmenter was given and writes a white-square mask per frame it saw. */
    const espia = (vistos: number[]): Segmenter => ({
      id: "vision",
      nombre: "espía",
      availability: async () => ({ id: "vision", listo: true, falta: [] }),
      run: async (i) => {
        for (const f of readdirSync(i.framesDir).sort()) {
          const n = Number(f.slice(2, 8));
          vistos.push(n);
          writeFileSync(join(i.masksDir, maskName(n)), grayPng(8, 8, (x) => (x >= 2 && x < 6 ? 255 : 0)));
        }
      },
    });

    it("recorta el video con las tomas y no segmenta los cuadros de apoyo: ahí la máscara queda vacía", async () => {
      apoyoAprobado([{ ini: 1, fin: 2 }]);
      const vistos: number[] = [];
      const s = setup({ videoFrames: 90, writeFrames: true, });
      s.deps.segmenters = [espia(vistos)];
      const r = await runMattePass(s.deps, { scriptId: "g1" });
      expect(r.estado).toBe("validada");
      // 30 fps: seconds 1 to 2 are frames 31 to 60
      expect(vistos).toEqual([...Array.from({ length: 30 }, (_, i) => i + 1), ...Array.from({ length: 30 }, (_, i) => i + 61)]);
      const masks = s.masks();
      expect(masks).toHaveLength(90);
      const vacia = grayPng(8, 8, 0);
      expect(masks.slice(30, 60).every((m) => m.equals(vacia))).toBe(true);
      expect(masks[0]!.equals(vacia)).toBe(false);
      expect(masks[89]!.equals(vacia)).toBe(false);
      // the matte belongs to the video with the support takes
      const mate = MateFileSchema.parse(JSON.parse(await readFile(join(dir, "mate.json"), "utf8")));
      expect(mate.cuadros).toBe(90);
    });

    it("con las tomas de apoyo sin aprobar sigue usando el video cortado y segmenta todo", async () => {
      apoyoAprobado([{ ini: 1, fin: 2 }]);
      writeFileSync(join(dir, "apoyo-estado.json"), JSON.stringify({ version: 1, estado: "generada", huella: "h", huellaEntradas: "e", archivos: [], avisos: [], actualizado: NOW.toISOString() }));
      const vistos: number[] = [];
      const s = setup({ videoFrames: 90, writeFrames: true });
      s.deps.segmenters = [espia(vistos)];
      await runMattePass(s.deps, { scriptId: "g1" });
      expect(vistos).toHaveLength(90);
    });
  });
  it("un video sin persona: el recorte queda vacío y lo dice claro", async () => {
    const s = setup({ person: false });
    const r = await runMattePass(s.deps, { scriptId: "g1" });
    expect(r.estado).toBe("validada");
    if (r.estado === "validada") expect(r.avisos.join(" ")).toMatch(/No encontré a ninguna persona/);
  });
  it("si el programa de recorte falla: no queda mate ni carpeta temporal, y no se puede aprobar", async () => {
    const s = setup({ segmenter: createFakeSegmenter({ fail: true }) });
    await expect(runMattePass(s.deps, { scriptId: "g1" })).rejects.toThrow(/El programa de recorte se detuvo/);
    expect(existsSync(join(dir, "recorte-tmp"))).toBe(false);
    expect(existsSync(join(dir, "mate.mp4"))).toBe(false);
    expect((await readState(dir))!.pasadas[1]!.estado).toBe("generada");
    await expect(approveMattePass(s.deps, { scriptId: "g1" })).rejects.toThrow(/validada/);
  });
  it("menos máscaras que cuadros: rellena y avisa; ninguna máscara: error claro", async () => {
    const s = setup({ segmenter: createFakeSegmenter({ total: 57 }) });
    const r = await runMattePass(s.deps, { scriptId: "g1" });
    expect(r.estado).toBe("validada");
    if (r.estado === "validada") expect(r.avisos.join(" ")).toMatch(/3 cuadros/);
    const enc = s.fake.calls.find((c) => kinds([c])[0] === "encode")!;
    expect(enc.args[enc.args.indexOf("-vf") + 1]).toMatch(/^tpad=stop_mode=clone:stop=3,/);
    const z = setup({ segmenter: createFakeSegmenter({ total: 0 }) });
    await expect(runMattePass(z.deps, { scriptId: "g1", rehacer: true })).rejects.toThrow(MateInvalidError);
    expect(existsSync(join(dir, "recorte-tmp"))).toBe(false);
  });
  it("sin cambios no vuelve a recortar; con otra calidad sí", async () => {
    await runMattePass(setup().deps, { scriptId: "g1" });
    const again = setup();
    expect(await runMattePass(again.deps, { scriptId: "g1" })).toEqual({ estado: "ya-validada" });
    expect(again.fake.calls).toEqual([]);
    const precisa = setup({ estilo: { ...ON, recorte: { ...ON.recorte, calidad: "precisa" } } });
    expect((await runMattePass(precisa.deps, { scriptId: "g1" })).estado).toBe("validada");
    expect(precisa.segmenter.calls[0]!.calidad).toBe("precisa");
  });
  it("rehacer con las pasadas 3 a 5 aprobadas pide --rehacer; con él vuelven a pendiente", async () => {
    const st = (await readState(dir))!;
    const ok = (n: number) => ({ ...st.pasadas[n - 1]!, estado: "aprobada" as const, huellaPlan: "h" });
    const skipped = { ...st.pasadas[1]!, estado: "omitida" as const, avisos: ["Este estilo no usa texto detrás de la cabeza."] };
    await writeState(dir, { ...st, pasadas: [st.pasadas[0]!, skipped, ok(3), ok(4), ok(5)] });
    const before = await readFile(join(dir, "estado.json"), "utf8");
    const s = setup();
    await expect(runMattePass(s.deps, { scriptId: "g1" })).rejects.toThrow(ReopensLaterPassesError);
    await expect(runMattePass(s.deps, { scriptId: "g1" })).rejects.toThrow(/vuelve a abrir los subtítulos, los gráficos y el sonido/);
    expect(await readFile(join(dir, "estado.json"), "utf8")).toBe(before);
    expect(s.fake.calls).toEqual([]);
    const r = await runMattePass(s.deps, { scriptId: "g1", rehacer: true });
    expect(r.estado).toBe("validada");
    expect((await readState(dir))!.pasadas.map((p) => p.estado)).toEqual(["aprobada", "validada", "pendiente", "pendiente", "pendiente"]);
  });
  it("aprobar: antes de validada no; después sí, y la siguiente es la 3", async () => {
    const s = setup();
    await expect(approveMattePass(s.deps, { scriptId: "g1" })).rejects.toThrow();
    await runMattePass(s.deps, { scriptId: "g1" });
    const { estado } = await approveMattePass(s.deps, { scriptId: "g1" });
    expect(estado.pasadas[1]!.estado).toBe("aprobada");
    expect(nextPass(estado)).toBe(3);
    expect(await runMattePass(s.deps, { scriptId: "g1" })).toEqual({ estado: "ya-aprobada" });
  });
  it("aprobar se niega si el mate ya no coincide con el video", async () => {
    const s = setup();
    await runMattePass(s.deps, { scriptId: "g1" });
    writeFileSync(join(dir, "cortado.mp4"), "otro corte");
    await expect(approveMattePass(s.deps, { scriptId: "g1" })).rejects.toThrow(MateInvalidError);
  });
  it("un mate.json roto (JSON a medias) se dice en simple, sin errores técnicos", async () => {
    const s = setup();
    await runMattePass(s.deps, { scriptId: "g1" });
    writeFileSync(join(dir, "mate.json"), '{"version": 1, "motor": "vis');
    const r = await readMate(s.deps, dir);
    expect(r?.mate).toBeNull();
    expect(r?.errores).toEqual(["mate.json está dañado: vuelve a hacer el recorte con pnpm run edit g1 --pasada 2 --rehacer"]);
    const err = await approveMattePass(s.deps, { scriptId: "g1" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MateInvalidError);
    expect((err as Error).message).not.toMatch(/JSON|Unexpected|SyntaxError|position/);
  });
});

describe("estado: la pasada 2 existe", () => {
  it("IMPLEMENTED_PASSES incluye la 2 y nextPass va 1 → 2 → 3", async () => {
    expect(IMPLEMENTED_PASSES).toEqual([1, 2, 3, 4, 5]);
    expect(nextPass((await readState(dir))!)).toBe(2);
  });
});
