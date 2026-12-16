import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { ProcessError, createRunProcess } from "../../src/edit/proc.ts";

interface Step { exitCode?: number; stdout?: string; stderr?: string; hang?: boolean; error?: Error }

function fakeSpawn(step: Step) {
  const calls: { cmd: string; args: string[]; opts: unknown }[] = [];
  const kills: string[] = [];
  const impl = (cmd: string, args: string[], opts: unknown) => {
    calls.push({ cmd, args, opts });
    const child = new EventEmitter() as any;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = (sig?: string) => { kills.push(sig ?? "SIGTERM"); return true; };
    queueMicrotask(() => {
      if (step.error) return void child.emit("error", step.error);
      if (step.hang) return;
      if (step.stdout) child.stdout.emit("data", Buffer.from(step.stdout));
      if (step.stderr) child.stderr.emit("data", Buffer.from(step.stderr));
      child.emit("close", step.exitCode ?? 0);
    });
    return child;
  };
  return { impl: impl as any, calls, kills };
}

describe("createRunProcess", () => {
  it("resuelve con stdout y stderr, sin shell", async () => {
    const f = fakeSpawn({ stdout: "ok", stderr: "aviso" });
    await expect(createRunProcess(f.impl)("ffmpeg", ["-version"])).resolves.toEqual({ stdout: "ok", stderr: "aviso" });
    expect(f.calls[0]?.opts).toMatchObject({ shell: false, windowsHide: true });
  });
  it("un código distinto de 0 rechaza con ProcessError", async () => {
    const f = fakeSpawn({ exitCode: 1, stderr: "boom" });
    const err = await createRunProcess(f.impl)("ffmpeg", []).catch((e) => e);
    expect(err).toBeInstanceOf(ProcessError);
    expect(err.code).toBe(1);
    expect(err.message).toMatch(/falló \(código 1\)/);
  });
  it("ENOENT marca notFound", async () => {
    const f = fakeSpawn({ error: Object.assign(new Error("spawn ffmpeg ENOENT"), { code: "ENOENT" }) });
    const err = await createRunProcess(f.impl)("ffmpeg", []).catch((e) => e);
    expect(err.notFound).toBe(true);
    expect(err.message).toMatch(/no se encontró «ffmpeg»/);
  });
  it("el tiempo límite cancela el proceso", async () => {
    const f = fakeSpawn({ hang: true });
    await expect(createRunProcess(f.impl)("ffmpeg", [], { timeoutMs: 20 })).rejects.toThrow(/tiempo límite/);
    expect(f.kills).toEqual(["SIGKILL"]);
  });
  it("un proceso sin avance (ni salida ni cambios) se cancela como atascado", async () => {
    const f = fakeSpawn({ hang: true });
    const err = await createRunProcess(f.impl)("hyperframes", [], { timeoutMs: 5000, stallMs: 40, progress: () => "igual" }).catch((e) => e);
    expect(err).toBeInstanceOf(ProcessError);
    expect(err.stalled).toBe(true);
    expect(err.message).toMatch(/sin avanzar/);
    expect(f.kills).toEqual(["SIGKILL"]);
  });
  it("si el avance cambia, no se cancela como atascado", async () => {
    const f = fakeSpawn({ hang: true });
    let n = 0;
    const err = await createRunProcess(f.impl)("hyperframes", [], { timeoutMs: 150, stallMs: 40, progress: () => String(n++) }).catch((e) => e);
    expect(err.stalled).toBeFalsy();
    expect(err.message).toMatch(/tiempo límite/);
  });
  it("al cancelar mata todo el árbol de procesos (grupo en POSIX)", async () => {
    const killed: { pid?: number }[] = [];
    const f = fakeSpawn({ hang: true });
    const impl = ((c: string, a: string[], o: unknown) => { const ch = f.impl(c, a, o); ch.pid = 4242; return ch; }) as any;
    await createRunProcess(impl, (child) => void killed.push({ pid: child.pid }))("x", [], { timeoutMs: 20 }).catch(() => {});
    expect(killed).toEqual([{ pid: 4242 }]);
  });
  it("pide un grupo de procesos propio solo cuando vigila el avance", async () => {
    const f = fakeSpawn({ stdout: "ok" });
    await createRunProcess(f.impl)("a", [], { stallMs: 1000, progress: () => "x" });
    expect((f.calls[0]?.opts as any).detached).toBe(process.platform !== "win32");
  });
  it("nunca deja una URL en el mensaje de error", async () => {
    const f = fakeSpawn({ exitCode: 1, stderr: "fail https://x.example/secret?token=ABC done" });
    const err = await createRunProcess(f.impl)("ffmpeg", []).catch((e) => e);
    expect(err.message).not.toContain("token=ABC");
    expect(err.message).not.toContain("x.example");
  });
  it("proceso real: node", async () => {
    const r = await createRunProcess()(process.execPath, ["-e", "process.stdout.write('hola')"]);
    expect(r.stdout).toBe("hola");
  });
});
