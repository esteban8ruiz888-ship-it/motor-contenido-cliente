import { createReadStream, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import type { RunProcess } from "./proc.ts";
import { COMANDO_PREPARAR, type Segmenter, type SegmenterAvailability } from "./segmenter.ts";

/** `recorte-modelos.json`: what may be downloaded, from where, how big and under which license. Filled only after the person confirms it. */
export const ModeloCatalogoSchema = z.object({
  modelos: z.array(
    z.object({
      id: z.enum(["modnet", "mediapipe"]),
      archivo: z.string().regex(/^[\w.-]+$/),
      url: z.string().url().nullable(),
      bytes: z.number().int().positive().nullable(),
      sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
      licencia: z.string().min(1),
      fuente: z.string().min(1),
    }),
  ),
});
export type ModeloCatalogo = z.infer<typeof ModeloCatalogoSchema>;
export type ModeloEntry = ModeloCatalogo["modelos"][number];

/** The private Python environment the setup command creates (never the system Python). */
export function venvPython(cacheDir: string, platform: NodeJS.Platform): string {
  return platform === "win32" ? join(cacheDir, "recorte-venv", "Scripts", "python.exe") : join(cacheDir, "recorte-venv", "bin", "python3");
}

export const modelPath = (cacheDir: string, e: ModeloEntry) => join(cacheDir, "modelos", e.archivo);

export function sha256OfFile(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(path).on("data", (c) => h.update(c)).on("error", reject).on("end", () => resolve(h.digest("hex")));
  });
}

/** MODNet (ONNX) or, as the last resort, MediaPipe's selfie segmenter, through our Python helper. */
export function createOnnxSegmenter(d: {
  run: RunProcess;
  platform: NodeJS.Platform;
  cacheDir: string;
  modelId: "modnet" | "mediapipe";
  scriptPath: string;
  catalogo: ModeloCatalogo;
}): Segmenter {
  const id = d.modelId === "modnet" ? "onnx" : "mediapipe";
  const entry = d.catalogo.modelos.find((m) => m.id === d.modelId);
  const python = venvPython(d.cacheDir, d.platform);
  return {
    id,
    nombre: d.modelId === "modnet" ? "MODNet" : "MediaPipe",
    async availability(): Promise<SegmenterAvailability> {
      const no = (falta: string): SegmenterAvailability => ({ id, listo: false, falta: [falta] });
      // Not confirmed yet (where it comes from, its fingerprint): `recorte:preparar` cannot fetch it either.
      if (!entry || entry.sha256 === null || entry.url === null) return { ...no("falta confirmar el modelo de recorte"), preparable: false };
      if (!existsSync(python)) return no("falta preparar Python para el recorte");
      const file = modelPath(d.cacheDir, entry);
      if (!existsSync(file)) return no("falta el modelo de recorte");
      // Checked on every run: a damaged or swapped file is never used.
      if ((await sha256OfFile(file)) !== entry.sha256) return no(`el archivo del modelo está dañado; vuelve a correr ${COMANDO_PREPARAR}`);
      return { id, listo: true, falta: [] };
    },
    async run(i) {
      if (!entry) throw new Error("falta confirmar el modelo de recorte");
      await d.run(python, [d.scriptPath, "--modelo", modelPath(d.cacheDir, entry), "--frames", i.framesDir, "--masks", i.masksDir, "--lado", "512"], { timeoutMs: 60 * 60_000 });
    },
  };
}
