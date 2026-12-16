import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HUELLA_FINA, rehacerFino, reabrirDesde } from "../../src/edit/edicion-fina-run.ts";
import type { PasosFinos } from "../../src/edit/edicion-fina-run.ts";
import { newState, readState, writeState } from "../../src/edit/state.ts";

const now = new Date("2026-12-15T10:00:00Z");
async function proyecto() {
  const dir = await mkdtemp(join(tmpdir(), "fino-run-"));
  const s = newState({ scriptId: "x", toma: { archivo: "a", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true }, now });
  const ap = (n: number, extra = {}) => ({ ...s.pasadas[n - 1]!, estado: "aprobada" as const, huellaPlan: `h${n}`, ...extra });
  await writeState(dir, { ...s, pasadas: [ap(1), { ...s.pasadas[1]!, estado: "omitida" as const }, ap(3, { archivos: ["subtitulos.json", "FINAL.mp4"] }), ap(4), ap(5)] });
  await writeFile(join(dir, "FINAL.mp4"), "final");
  await writeFile(join(dir, "subtitulado.mp4"), "sub");
  await writeFile(join(dir, "plan-graficos.json"), "{}");
  return dir;
}
const pasos = (log: string[]): PasosFinos => ({
  apoyo: async () => void log.push("apoyo"),
  subtitulos: async () => void log.push("subtitulos"),
  graficos: async (g) => void log.push(`graficos:${g}`),
  sonido: async (r) => void log.push(`sonido:${r}`),
});

describe("rehacer solo lo necesario", () => {
  it("desde los gráficos: no toca los subtítulos y el FINAL vuelve al video de subtítulos", async () => {
    const dir = await proyecto();
    const log: string[] = [];
    await writeFile(join(dir, "aprobacion-graficos.json"), JSON.stringify({ version: 1, planHuella: "p", gancho: 2, fecha: "x" }));
    await rehacerFino({ dir, desde: "graficos", now: () => now, pasos: pasos(log) });
    expect(log).toEqual(["graficos:2", "sonido:false"]);
    const s = (await readState(dir))!;
    expect(s.pasadas[2]!.estado).toBe("aprobada");
    expect(s.pasadas[3]!.estado).toBe("pendiente");
    expect(await readFile(join(dir, "FINAL.mp4"), "utf8")).toBe("sub");
  });
  it("desde los subtítulos: deja el plan como del cliente y lo demás pendiente", async () => {
    const dir = await proyecto();
    await reabrirDesde(dir, "subtitulos", now);
    const s = (await readState(dir))!;
    expect(s.pasadas[2]).toMatchObject({ estado: "generada", huellaPlan: HUELLA_FINA });
    expect(s.pasadas.slice(3).every((p) => p.estado === "pendiente")).toBe(true);
  });
  it("desde el apoyo corre todo en orden; desde el sonido solo el sonido", async () => {
    const dir = await proyecto();
    const log: string[] = [];
    await rehacerFino({ dir, desde: "apoyo", now: () => now, pasos: pasos(log) });
    expect(log).toEqual(["apoyo", "subtitulos", "graficos:null", "sonido:false"]);
    const dir2 = await proyecto();
    const log2: string[] = [];
    await rehacerFino({ dir: dir2, desde: "sonido", now: () => now, pasos: pasos(log2) });
    expect(log2).toEqual(["sonido:true"]);
  });
});
