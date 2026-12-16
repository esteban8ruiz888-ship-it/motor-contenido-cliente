import { createWriteStream, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { runSetup } from "../edit/model-setup.ts";
import { createRunProcess, type RunProcess } from "../edit/proc.ts";
import { recorteCacheDir } from "../edit/segmenter.ts";
import { ModeloCatalogoSchema } from "../edit/segmenter-onnx.ts";
import { appleToolsPresent, createVisionSegmenter } from "../edit/segmenter-vision.ts";

// `pnpm run recorte:preparar`: the only command that may download something for the cutout, and only after a «sí».

const repo = (rel: string) => fileURLToPath(new URL(`../../${rel}`, import.meta.url));

async function answers(run: RunProcess, cmd: string): Promise<boolean> {
  try {
    await run(cmd, ["--version"], { timeoutMs: 30_000 });
    return true;
  } catch {
    return false;
  }
}

async function download(url: string, dest: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`No pude descargar el modelo (respuesta ${res.status}).`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(dest));
}

const platform = process.platform;
const run = createRunProcess();
const cacheDir = recorteCacheDir(platform, process.env, homedir());
const pythonBin = platform === "win32" ? "py" : "python3";
const modelo = process.argv.includes("--mediapipe") ? "mediapipe" : process.argv.includes("--onnx") ? "modnet" : undefined;

try {
  const catalogo = ModeloCatalogoSchema.parse(JSON.parse(readFileSync(repo("recorte-modelos.json"), "utf8")));
  // xcode-select first: without Apple's tools, running swiftc would open Apple's install window.
  const swiftcPresent = platform === "darwin" && (await appleToolsPresent(run)) && (await answers(run, "swiftc"));
  const pythonPresent = await answers(run, pythonBin);
  const vision = createVisionSegmenter({ run, platform, cacheDir, swiftBin: "swiftc", sourcePath: repo("native/macos/segmentar-persona.swift") });
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const r = await runSetup({
      platform,
      swiftcPresent,
      pythonPresent,
      pythonBin,
      cacheDir,
      catalogo,
      run,
      ask: async (q) => /^\s*s(i|í)?\s*$/i.test(await rl.question(`${q} `)),
      download,
      prepareVision: () => vision.prepare(),
      log: (l) => console.log(l),
      ...(modelo ? { modelo } : {}),
    });
    if (r.estado === "listo") console.log("Ya puedes correr: pnpm run edit <id> --pasada 2");
  } finally {
    rl.close();
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
