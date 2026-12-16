import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { RunProcess } from "./proc.ts";
import { COMANDO_PREPARAR } from "./segmenter.ts";
import { modelPath, sha256OfFile, venvPython, type ModeloCatalogo, type ModeloEntry } from "./segmenter-onnx.ts";

// The ONLY code that may download anything for the cutout. It is reached only from `pnpm run recorte:preparar`, it says
// what, from where, how big and under which license, and it asks once. `pnpm run edit` never imports this file.

const mb = (bytes: number | null, estimado: string) => (bytes === null ? `${estimado} (por confirmar)` : `${String(Math.round(bytes / 100_000) / 10).replace(".", ",")} MB`);
const PREGUNTA = "¿Lo descargo? (s/n)";

/**
 * Exact versions, so every computer installs the same thing (checked on PyPI, 2026-12-09). numpy 2.5.5 needs Python 3.12+,
 * onnxruntime 1.32.0 and pillow 13.0.0 need 3.11+: hence «Python 3.12 o más nuevo». mediapipe 1.3.0 leaves numpy free.
 */
export const PAQUETES = {
  modnet: ["onnxruntime==1.32.0", "numpy==2.5.5", "pillow==13.0.0"],
  mediapipe: ["mediapipe==1.3.0", "numpy==2.5.5", "pillow==13.0.0"],
} as const;

function onnxText(a: { pythonPresent: boolean; entry: ModeloEntry }): string[] {
  const e = a.entry;
  const desde = e.url ?? "(dirección por confirmar)";
  const lines = ["Para recortar a la persona necesito descargar, con tu permiso:"];
  if (!a.pythonPresent) lines.push("- Python 3.12 o más nuevo (unos 25 MB). No lo encontré: instálalo tú desde python.org y vuelve a correr " + `${COMANDO_PREPARAR}.`);
  if (e.id === "mediapipe") {
    lines.push("- El programa de Python mediapipe (licencia Apache-2.0), más de 100 MB porque trae otros programas, en una carpeta privada.");
    lines.push(`- El modelo de MediaPipe para recortar personas (licencia ${e.licencia}), ${mb(e.bytes, "0,3 MB")}, desde ${desde}.`);
    lines.push("Ojo: este recorte es más tosco en el pelo que los otros.");
    lines.push("En total, unos 100 MB o más.");
  } else {
    lines.push("- Los programas de Python onnxruntime (licencia MIT), numpy (BSD) y pillow (HPND), unos 60–70 MB, en una carpeta privada.");
    lines.push(`- El modelo MODNet (licencia ${e.licencia}), ${mb(e.bytes, "unos 25 MB")}, desde ${desde}.`);
    lines.push("En total, unos 100 MB.");
  }
  lines.push(PREGUNTA);
  return lines;
}

/** The plain-Spanish permission text for this computer. */
export function describeSetup(a: { platform: NodeJS.Platform; swiftcPresent: boolean; pythonPresent: boolean; entry: ModeloEntry | null }): string {
  if (a.platform === "darwin" && a.swiftcPresent) {
    return "No hay nada que descargar: el recorte usa Vision, que viene con macOS. Solo compilo un programa pequeño de esta carpeta con el compilador de Apple que ya tienes (tarda unos segundos).";
  }
  const lines: string[] = [];
  if (a.platform === "darwin") {
    lines.push("Opción 1: las herramientas de Apple (Xcode Command Line Tools), cerca de 1 GB, licencia de Apple. Las instalas tú con: xcode-select --install, y después vuelves a correr " + `${COMANDO_PREPARAR}.`);
    lines.push("Opción 2, sin las herramientas de Apple:");
  }
  if (a.entry) lines.push(...onnxText({ pythonPresent: a.pythonPresent, entry: a.entry }));
  else lines.push("Falta confirmar el modelo de recorte para este computador.");
  return lines.join("\n");
}

export interface SetupDeps {
  platform: NodeJS.Platform;
  swiftcPresent: boolean;
  pythonPresent: boolean;
  /** The system Python that creates the private environment (`python3` on Mac, `py` on Windows). */
  pythonBin: string;
  cacheDir: string;
  catalogo: ModeloCatalogo;
  run: RunProcess;
  ask: (pregunta: string) => Promise<boolean>;
  download: (url: string, dest: string) => Promise<void>;
  /** Compiles our Vision helper (Mac with swiftc). */
  prepareVision: () => Promise<string>;
  log: (line: string) => void;
  modelo?: "modnet" | "mediapipe";
}

export type SetupResult = { estado: "listo"; motor: "vision" | "onnx" | "mediapipe" } | { estado: "cancelado" | "sin-confirmar" | "falta-python" };

export async function runSetup(d: SetupDeps): Promise<SetupResult> {
  if (d.platform === "darwin" && d.swiftcPresent && d.modelo === undefined) {
    d.log(describeSetup({ platform: d.platform, swiftcPresent: true, pythonPresent: d.pythonPresent, entry: null }));
    await d.prepareVision();
    d.log("Listo: el recorte de Apple quedó preparado.");
    return { estado: "listo", motor: "vision" };
  }
  const id = d.modelo ?? "modnet";
  const entry = d.catalogo.modelos.find((m) => m.id === id) ?? null;
  if (!entry || entry.sha256 === null || entry.url === null) {
    d.log("Todavía falta confirmar el modelo de recorte (de dónde se baja, cuánto pesa y su huella). No descargué nada.");
    return { estado: "sin-confirmar" };
  }
  const texto = describeSetup({ platform: d.platform, swiftcPresent: d.swiftcPresent, pythonPresent: d.pythonPresent, entry });
  d.log(texto);
  if (!d.pythonPresent) return { estado: "falta-python" };
  if (!(await d.ask(PREGUNTA))) {
    d.log("No descargué nada. El video sigue sin texto detrás de la cabeza.");
    return { estado: "cancelado" };
  }

  const venv = join(d.cacheDir, "recorte-venv");
  await mkdir(d.cacheDir, { recursive: true });
  await d.run(d.pythonBin, ["-m", "venv", venv], { timeoutMs: 10 * 60_000 });
  const paquetes = PAQUETES[id];
  await d.run(venvPython(d.cacheDir, d.platform), ["-m", "pip", "install", ...paquetes], { timeoutMs: 30 * 60_000 });

  const dest = modelPath(d.cacheDir, entry);
  const tmp = `${dest}.tmp`;
  await mkdir(join(d.cacheDir, "modelos"), { recursive: true });
  try {
    await d.download(entry.url, tmp);
    if ((await sha256OfFile(tmp)) !== entry.sha256) {
      throw new Error("El archivo descargado no coincide con el esperado (puede estar dañado o haber cambiado). Lo borré; no usé nada.");
    }
    await rename(tmp, dest);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  d.log("Listo: el recorte quedó preparado.");
  return { estado: "listo", motor: id === "mediapipe" ? "mediapipe" : "onnx" };
}
