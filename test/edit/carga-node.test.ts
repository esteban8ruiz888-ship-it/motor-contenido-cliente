import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("el comando del editor carga en Node tal cual", () => {
  it("ningún archivo que carga usa sintaxis que Node no sabe quitar (propiedades en el constructor, enum, namespace)", () => {
    // Node runs the .ts files directly (type stripping): one constructor parameter property anywhere in the import graph and
    // `pnpm run edit` dies before doing anything. Importing the module checks the whole graph; nothing runs (no arguments are read here).
    const modulo = fileURLToPath(new URL("../../src/edit/run-transcriber.ts", import.meta.url));
    const cutPass = fileURLToPath(new URL("../../src/edit/cut-pass.ts", import.meta.url));
    const codigo = `await import(${JSON.stringify(modulo)}); await import(${JSON.stringify(cutPass)}); console.log("ok")`;
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", codigo], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    expect(out.trim()).toBe("ok");
  });
});
