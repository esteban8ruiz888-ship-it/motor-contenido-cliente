import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getScript, saveScript, setScriptStatus } from "../../src/db/repo.ts";
import { EditManifestSchema } from "../../src/export/manifest.ts";
import { ExportError, exportForEdit } from "../../src/export/run.ts";
import { parseScriptMd } from "../../src/export/parse.ts";
import { renderScriptMd } from "../../src/scripting/schema.ts";
import { memDb } from "../runner/helpers.ts";
import { NOW, validScript } from "../scripting/helpers.ts";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "export-"));
  dirs.push(d);
  return d;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function seed() {
  const db = await memDb();
  const script = validScript();
  const id = await saveScript(db, {
    title: script.title,
    bodyMd: renderScriptMd(script),
    pillar: script.pillar,
    hookPattern: script.hookPattern,
    format: script.format,
    angle: script.angle,
    ctaType: script.ctaType,
    createdAt: 1,
  });
  return { db, id, script };
}

describe("parseScriptMd", () => {
  it("is the inverse of renderScriptMd", () => {
    const s = validScript();
    const p = parseScriptMd(renderScriptMd(s));
    expect(p).toEqual({ title: s.title, hook: s.hook, sections: s.sections, cta: s.cta, onScreenText: s.onScreenText });
  });
});

describe("exportForEdit", () => {
  it("writes manifest.json and guion.md and the manifest parses back", async () => {
    const { db, id, script } = await seed();
    const out = await tmp();
    const takesDir = await tmp();
    await writeFile(join(takesDir, "t1.mp4"), "abc");
    const res = await exportForEdit({ db, scriptId: id, takesDir, outRoot: out, now: NOW });
    expect(res.manifestPath).toBe(join(out, id, "manifest.json"));
    expect(res.scriptPath).toBe(join(out, id, "guion.md"));
    expect(res.takesFound).toBe(1);
    const onDisk = JSON.parse(await readFile(res.manifestPath, "utf8"));
    expect(EditManifestSchema.parse(onDisk)).toEqual(res.manifest);
    expect(onDisk.takes).toEqual([{ path: join(takesDir, "t1.mp4"), sizeBytes: 3 }]);
    expect(onDisk.cta.type).toBe(script.ctaType);
    expect(await readFile(res.scriptPath, "utf8")).toBe(renderScriptMd(script));
  });

  it("works without a takes directory", async () => {
    const { db, id } = await seed();
    const res = await exportForEdit({ db, scriptId: id, outRoot: await tmp(), now: NOW });
    expect(res.takesFound).toBe(0);
    expect(res.manifest.takes).toEqual([]);
  });

  it("raises a typed error for an unknown script", async () => {
    const { db } = await seed();
    const err = await exportForEdit({ db, scriptId: "nope", outRoot: await tmp(), now: NOW }).catch((e) => e);
    expect(err).toBeInstanceOf(ExportError);
    expect(err.code).toBe("not_found");
  });

  it("raises a typed error for a rejected script", async () => {
    const { db, id } = await seed();
    await setScriptStatus(db, id, "rejected");
    const err = await exportForEdit({ db, scriptId: id, outRoot: await tmp(), now: NOW }).catch((e) => e);
    expect(err).toBeInstanceOf(ExportError);
    expect(err.code).toBe("rejected");
  });

  it("does not change the script status", async () => {
    const { db, id } = await seed();
    await setScriptStatus(db, id, "approved");
    await exportForEdit({ db, scriptId: id, outRoot: await tmp(), now: NOW });
    expect((await getScript(db, id))?.status).toBe("approved");
  });
});

describe("exportForEdit with a script that has a top title, shots and dialogue", () => {
  it("puts them in manifest.json for the editor", async () => {
    const db = await memDb();
    const script = {
      ...validScript(),
      topTitle: "Tu conjunto sin chats repetidos",
      shots: [{ line: "Respondes lo mismo", image: "Celular lleno de chats" }],
      dialogue: [
        { speaker: "A" as const, text: "¿Otra vez el horario?" },
        { speaker: "B" as const, text: "Eso ya lo responde el agente." },
      ],
    };
    const id = await saveScript(db, {
      title: script.title,
      bodyMd: renderScriptMd(script),
      pillar: script.pillar,
      hookPattern: script.hookPattern,
      format: script.format,
      angle: script.angle,
      ctaType: script.ctaType,
      createdAt: 1,
    });
    const out = await tmp();
    const res = await exportForEdit({ db, scriptId: id, outRoot: out, now: NOW });
    const written = EditManifestSchema.parse(JSON.parse(await readFile(res.manifestPath, "utf8")));
    expect(written.topTitle).toBe("Tu conjunto sin chats repetidos");
    expect(written.shots).toEqual(script.shots);
    expect(written.dialogue).toEqual(script.dialogue);
  });
});
