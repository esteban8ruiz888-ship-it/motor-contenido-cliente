import { describe, expect, it } from "vitest";
import { createFakeRunProcess } from "../../src/edit/fake-proc.ts";
import { buildRenderArgs, hyperframesPreflight, parseVersion, renderComposition, renderPorTrozos, resolveHyperframes, TROZO_S } from "../../src/edit/hyperframes.ts";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderProgress } from "../../src/edit/hyperframes.ts";
import { ProcessError } from "../../src/edit/proc.ts";

describe("resolveHyperframes", () => {
  it("en Mac usa el programa del PATH", () => {
    expect(resolveHyperframes({ platform: "darwin", env: {}, nodeBin: "/n" })).toEqual({ cmd: "hyperframes", prefix: [] });
  });
  it("HYPERFRAMES_BIN con un script .mjs se ejecuta con node", () => {
    expect(resolveHyperframes({ platform: "darwin", env: { HYPERFRAMES_BIN: "/x/hyperframes.mjs" }, nodeBin: "/n" })).toEqual({ cmd: "/n", prefix: ["/x/hyperframes.mjs"] });
  });
  it("HYPERFRAMES_BIN con un ejecutable se usa tal cual", () => {
    expect(resolveHyperframes({ platform: "darwin", env: { HYPERFRAMES_BIN: "/x/hf" }, nodeBin: "/n" })).toEqual({ cmd: "/x/hf", prefix: [] });
  });
  it("en Windows busca el script de npm y lo ejecuta con node", () => {
    const env = { APPDATA: "C:\\Users\\a\\AppData\\Roaming" };
    expect(resolveHyperframes({ platform: "win32", env, nodeBin: "node.exe", isFile: () => true })).toEqual({
      cmd: "node.exe",
      prefix: ["C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\hyperframes\\bin\\hyperframes.mjs"],
    });
    expect(resolveHyperframes({ platform: "win32", env, nodeBin: "node.exe", isFile: () => false })).toEqual({ cmd: "hyperframes", prefix: [] });
  });

  const NPM_SHIM = '@ECHO off\r\nSET dp0=%~dp0\r\n"%_prog%"  "%dp0%\\node_modules\\hyperframes\\bin\\hyperframes.mjs" %*\r\n';
  const PNPM_SHIM = '@SETLOCAL\r\n"%_prog%" "%dp0%\\global\\5\\node_modules\\hyperframes\\bin\\hyperframes.mjs" %*\r\n';
  const fakeFs = (files: Record<string, string>) => ({ isFile: (p: string) => p in files, readText: (p: string) => files[p] ?? null });

  it("en Windows, un .cmd del PATH no se ejecuta: se lee el script que llama y se corre con node", () => {
    const fs = fakeFs({ "D:\\tools\\npm\\hyperframes.cmd": NPM_SHIM, "D:\\tools\\npm\\node_modules\\hyperframes\\bin\\hyperframes.mjs": "" });
    const env = { PATH: "C:\\Windows;D:\\tools\\npm" };
    expect(resolveHyperframes({ platform: "win32", env, nodeBin: "node.exe", ...fs })).toEqual({
      cmd: "node.exe",
      prefix: ["D:\\tools\\npm\\node_modules\\hyperframes\\bin\\hyperframes.mjs"],
    });
  });
  it("en Windows, HYPERFRAMES_BIN apuntando a un .cmd (también de pnpm) se resuelve al script de dentro", () => {
    const fs = fakeFs({ "E:\\pnpm\\hyperframes.cmd": PNPM_SHIM, "E:\\pnpm\\global\\5\\node_modules\\hyperframes\\bin\\hyperframes.mjs": "" });
    expect(resolveHyperframes({ platform: "win32", env: { HYPERFRAMES_BIN: "E:\\pnpm\\hyperframes.cmd" }, nodeBin: "node.exe", ...fs })).toEqual({
      cmd: "node.exe",
      prefix: ["E:\\pnpm\\global\\5\\node_modules\\hyperframes\\bin\\hyperframes.mjs"],
    });
  });
  it("en Windows, un .cmd sin script legible cae al nombre simple (el aviso lo distingue de «no instalado»)", () => {
    const fs = fakeFs({ "D:\\npm\\hyperframes.cmd": "texto raro" });
    expect(resolveHyperframes({ platform: "win32", env: { PATH: "D:\\npm" }, nodeBin: "node.exe", ...fs })).toEqual({ cmd: "hyperframes", prefix: [] });
  });
  it("en Mac y Linux el PATH no se toca aunque haya archivos", () => {
    const fs = fakeFs({ "/usr/local/bin/hyperframes.cmd": NPM_SHIM });
    expect(resolveHyperframes({ platform: "darwin", env: { PATH: "/usr/local/bin" }, nodeBin: "/n", ...fs })).toEqual({ cmd: "hyperframes", prefix: [] });
  });
});

describe("buildRenderArgs", () => {
  it("video completo", () => {
    expect(buildRenderArgs({ projectDir: "p", output: "o.mp4", fps: 30 })).toEqual(["render", "p", "-o", "o.mp4", "--fps", "30", "--quiet", "--no-best-effort"]);
  });
  it("falla si el video base o la letra no cargan, en vez de dibujar igual (--no-best-effort, que existe en 0.9.67)", () => {
    expect(buildRenderArgs({ projectDir: "p", output: "o.mp4", fps: 30, start: 1, end: 2 })).toContain("--no-best-effort");
  });
  it("un tramo", () => {
    expect(buildRenderArgs({ projectDir: "p", output: "o.mp4", fps: 30, start: 4, end: 7 }).slice(-4)).toEqual(["--start", "4.000", "--end", "7.000"]);
  });
  it("sin un extremo no se manda el tramo", () => {
    expect(buildRenderArgs({ projectDir: "p", output: "o.mp4", fps: 30, start: 4 })).not.toContain("--start");
  });
});

describe("buildRenderArgs: workers", () => {
  it("sin workers, igual que antes; con workers, al final", () => {
    expect(buildRenderArgs({ projectDir: "p", output: "o.mp4", fps: 30 })).not.toContain("--workers");
    expect(buildRenderArgs({ projectDir: "p", output: "o.mp4", fps: 30, workers: 2 }).slice(-2)).toEqual(["--workers", "2"]);
  });
});

describe("parseVersion", () => {
  it("lee la primera versión", () => {
    expect(parseVersion("0.9.67\n")).toBe("0.9.67");
    expect(parseVersion("hyperframes v0.10.25")).toBe("0.10.25");
    expect(parseVersion("")).toBeNull();
  });
});

const tool = { cmd: "hyperframes", prefix: [] as string[] };

describe("hyperframesPreflight", () => {
  it("todo en orden", async () => {
    const fake = createFakeRunProcess(({ args }) => ({ stdout: args.includes("--version") ? "0.9.67\n" : "/ruta/chrome\n", stderr: "" }));
    expect(await hyperframesPreflight({ run: fake.run, tool, platform: "darwin" })).toEqual({ ok: true });
  });
  it("no instalado", async () => {
    const fake = createFakeRunProcess(() => {
      throw new ProcessError("no se encontró «hyperframes»", { notFound: true });
    });
    const r = await hyperframesPreflight({ run: fake.run, tool, platform: "darwin" });
    expect(!r.ok && r.reason).toContain("npm install -g hyperframes@0.9.67");
  });
  it("lo encuentra pero no lo puede ejecutar: no dice que hay que instalarlo", async () => {
    for (const boom of [new ProcessError("no se pudo ejecutar hyperframes: spawn EINVAL"), new Error("spawn EINVAL"), new ProcessError("hyperframes falló (código 1): boom", { code: 1 })]) {
      const fake = createFakeRunProcess(() => {
        throw boom;
      });
      const r = await hyperframesPreflight({ run: fake.run, tool, platform: "win32" });
      expect(!r.ok && r.reason).toMatch(/no pude ejecutarlo/);
      expect(!r.ok && r.reason).not.toContain("Instálalo con");
      expect(!r.ok && r.reason).toContain("reinstalarlo");
    }
  });
  it("responde pero sin una versión legible", async () => {
    const fake = createFakeRunProcess(() => ({ stdout: "hola", stderr: "" }));
    const r = await hyperframesPreflight({ run: fake.run, tool, platform: "darwin" });
    expect(!r.ok && r.reason).toMatch(/no pude ejecutarlo|no entiendo/);
  });
  it("otra versión", async () => {
    const fake = createFakeRunProcess(() => ({ stdout: "0.10.25\n", stderr: "" }));
    const r = await hyperframesPreflight({ run: fake.run, tool, platform: "darwin" });
    expect(!r.ok && r.reason).toContain("0.10.25");
    expect(!r.ok && r.reason).toContain("0.9.67");
  });
  it("falta el navegador de dibujo", async () => {
    const fake = createFakeRunProcess(({ args }) => {
      if (args.includes("--version")) return { stdout: "0.9.67\n", stderr: "" };
      throw new ProcessError("falló", { code: 1 });
    });
    const r = await hyperframesPreflight({ run: fake.run, tool, platform: "darwin" });
    expect(!r.ok && r.reason).toContain("hyperframes browser ensure");
  });
  it("el navegador devuelve una ruta vacía", async () => {
    const fake = createFakeRunProcess(({ args }) => ({ stdout: args.includes("--version") ? "0.9.67" : "\n", stderr: "" }));
    const r = await hyperframesPreflight({ run: fake.run, tool, platform: "darwin" });
    expect(!r.ok && r.reason).toContain("hyperframes browser ensure");
  });
});

describe("renderComposition", () => {
  it("pone el prefijo del programa antes de los argumentos", async () => {
    const fake = createFakeRunProcess(() => {});
    await renderComposition({ run: fake.run, tool: { cmd: "node.exe", prefix: ["C:\\h\\hyperframes.mjs"] }, projectDir: "p", output: "o.mp4", fps: 30 });
    expect(fake.calls[0]!.cmd).toBe("node.exe");
    expect(fake.calls[0]!.args[0]).toBe("C:\\h\\hyperframes.mjs");
    expect(fake.calls[0]!.args.slice(1, 3)).toEqual(["render", "p"]);
  });
  it("un archivo que falta se explica", async () => {
    const fake = createFakeRunProcess(() => {
      throw new ProcessError("hyperframes falló (código 1): GET assets/gsap.min.js 404", { code: 1, stderr: "GET assets/gsap.min.js 404" });
    });
    await expect(renderComposition({ run: fake.run, tool, projectDir: "p", output: "o.mp4", fps: 30 })).rejects.toThrow(/no encontró un archivo/);
  });
  it("un aviso de letra que HyperFrames resuelve solo no tapa la causa real del fallo", async () => {
    const stderr = "[WARN] [Compiler] Could not embed local font assets/fonts/Montserrat%5Bwght%5D.ttf: ENOENT: no such file or directory\nRender cancelled: render_cancelled_parent_exited";
    const fake = createFakeRunProcess(() => {
      throw new ProcessError(`hyperframes falló (código 1): ${stderr}`, { code: 1, stderr });
    });
    const err = await renderComposition({ run: fake.run, tool, projectDir: "p", output: "o.mp4", fps: 30 }).catch((e: Error) => e);
    expect((err as Error).message).not.toMatch(/no encontró un archivo/);
    expect((err as Error).message).toMatch(/render_cancelled_parent_exited/);
  });
  it("otros errores pasan tal cual", async () => {
    const fake = createFakeRunProcess(() => {
      throw new ProcessError("hyperframes falló (código 1): out of memory", { code: 1, stderr: "out of memory" });
    });
    await expect(renderComposition({ run: fake.run, tool, projectDir: "p", output: "o.mp4", fps: 30 })).rejects.toThrow(/out of memory/);
  });
  it("vigila el avance de la corrida (para no esperar 30 minutos a un render colgado)", async () => {
    const seen: unknown[] = [];
    const run = (async (_c: string, _a: string[], o: unknown) => { seen.push(o); return { stdout: "", stderr: "" }; }) as any;
    await renderComposition({ run, tool, projectDir: "p", output: "o.mp4", fps: 30 });
    expect(seen[0]).toMatchObject({ stallMs: 120_000 });
    expect(typeof (seen[0] as any).progress).toBe("function");
  });
  it("si el render se atasca lo reintenta una vez y avisa en español", async () => {
    let n = 0;
    const run = (async () => { if (n++ === 0) throw new ProcessError("hyperframes se quedó sin avanzar durante 120 s y se canceló", { stalled: true }); return { stdout: "", stderr: "" }; }) as any;
    const avisos: string[] = [];
    await renderComposition({ run, tool, projectDir: "p", output: "o.mp4", fps: 30, onNotice: (m) => avisos.push(m) });
    expect(n).toBe(2);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatch(/se quedó trabado.*otra vez/i);
  });
  it("si se atasca dos veces falla con un mensaje claro", async () => {
    const run = (async () => { throw new ProcessError("x", { stalled: true }); }) as any;
    await expect(renderComposition({ run, tool, projectDir: "p", output: "o.mp4", fps: 30, onNotice: () => {} })).rejects.toThrow(/dos veces/);
  });
  it("un error que no es de atasco no se reintenta", async () => {
    let n = 0;
    const run = (async () => { n++; throw new ProcessError("hyperframes falló (código 1): boom", { code: 1, stderr: "boom" }); }) as any;
    await expect(renderComposition({ run, tool, projectDir: "p", output: "o.mp4", fps: 30 })).rejects.toThrow(/boom/);
    expect(n).toBe(1);
  });
});

describe("renderProgress", () => {
  it("cambia cuando crece el archivo o aparece trabajo en la carpeta temporal, y no si nada se mueve", () => {
    const tmp = mkdtempSync(join(tmpdir(), "rp-"));
    const out = join(tmp, "o.mp4");
    const a = renderProgress(out, tmp);
    expect(renderProgress(out, tmp)).toBe(a);
    writeFileSync(out, "datos");
    const b = renderProgress(out, tmp);
    expect(b).not.toBe(a);
    mkdirSync(join(tmp, "hyperframes-frames"));
    expect(renderProgress(out, tmp)).not.toBe(b);
  });
});


describe("renderPorTrozos: un video largo se dibuja en trozos y se une sin recodificar", () => {
  const tool = { cmd: "hyperframes", prefix: [] as string[] };
  const montar = (opts: { falla?: number } = {}) => {
    const dir = mkdtempSync(join(tmpdir(), "trozos-"));
    let n = 0;
    const fake = createFakeRunProcess((c) => {
      if (c.cmd === "hyperframes") {
        if (opts.falla !== undefined && n++ === opts.falla) throw new ProcessError("hyperframes falló (código 1): boom", { code: 1, stderr: "boom" });
        writeFileSync(c.args[c.args.indexOf("-o") + 1]!, "parte");
      } else writeFileSync(c.args[c.args.length - 1]!, "unido");
    });
    return { dir, fake, output: join(dir, "subtitulado.tmp.mp4") };
  };
  const llamar = (m: ReturnType<typeof montar>, duracionS: number) =>
    renderPorTrozos({ run: m.fake.run, tool, projectDir: "p", output: m.output, fps: 30, duracionS, audioDe: "cortado.mp4", ffmpegBin: "ffmpeg" });

  it("un video corto se dibuja de una vez, igual que antes (sin ffmpeg)", async () => {
    const m = montar();
    await llamar(m, 60);
    expect(m.fake.calls).toHaveLength(1);
    expect(m.fake.calls[0]!.args).toEqual(["render", "p", "-o", m.output, "--fps", "30", "--quiet", "--no-best-effort"]);
  });

  it("289 s: trozos seguidos de 30 s, el último más corto, sin huecos ni solapes", async () => {
    const m = montar();
    await llamar(m, 289);
    const renders = m.fake.calls.filter((c) => c.cmd === "hyperframes");
    expect(renders).toHaveLength(10);
    const rangos = renders.map((c) => [Number(c.args[c.args.indexOf("--start") + 1]), Number(c.args[c.args.indexOf("--end") + 1])]);
    expect(rangos[0]).toEqual([0, TROZO_S]);
    expect(rangos[9]).toEqual([270, 289]);
    rangos.slice(1).forEach((r, k) => expect(r[0]).toBe(rangos[k]![1]));
  });

  it("une los trozos con ffmpeg sin recodificar el video y pone el audio del video original; no quedan partes sueltas", async () => {
    const m = montar();
    await llamar(m, 100);
    const ff = m.fake.calls.find((c) => c.cmd === "ffmpeg")!;
    expect(ff.args).toEqual(expect.arrayContaining(["-f", "concat", "-safe", "0", "-c", "copy", "-map", "0:v", "-map", "1:a?"]));
    expect(ff.args[ff.args.indexOf("-i", ff.args.indexOf("-i") + 1) + 1]).toBe("cortado.mp4");
    expect(ff.args[ff.args.length - 1]).toBe(m.output);
    expect(readFileSync(m.output, "utf8")).toBe("unido");
    expect(readdirSync(m.dir).filter((f) => f.includes("parte") || f.endsWith(".txt"))).toEqual([]);
  });

  it("si un trozo falla, el error sale tal cual y no quedan partes ni salida a medias", async () => {
    const m = montar({ falla: 2 });
    await expect(llamar(m, 200)).rejects.toThrow(/boom/);
    expect(readdirSync(m.dir)).toEqual([]);
    expect(existsSync(m.output)).toBe(false);
  });
});
