import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { getScript } from "../db/repo.ts";
import { buildEditManifest, type EditManifest } from "./manifest.ts";
import { parseScriptMd } from "./parse.ts";
import { findTakes } from "./takes.ts";

export type ExportErrorCode = "not_found" | "rejected" | "unparseable";

export class ExportError extends Error {
  readonly code: ExportErrorCode;
  constructor(code: ExportErrorCode, message: string) {
    super(message);
    this.name = "ExportError";
    this.code = code;
  }
}

export interface ExportResult {
  manifestPath: string;
  scriptPath: string;
  takesFound: number;
  manifest: EditManifest;
}

/** Writes manifest.json and guion.md for a script. Never changes the script's status. */
export async function exportForEdit(opts: {
  db: Client;
  scriptId: string;
  takesDir?: string;
  outRoot?: string;
  now: Date;
}): Promise<ExportResult> {
  const { db, scriptId, takesDir, outRoot = "out/edit", now } = opts;
  const row = await getScript(db, scriptId);
  if (!row) throw new ExportError("not_found", `El guion "${scriptId}" no existe.`);
  if (row.status === "rejected") throw new ExportError("rejected", `El guion "${scriptId}" fue rechazado y no se exporta.`);
  const parsed = parseScriptMd(row.bodyMd);
  if (!parsed) throw new ExportError("unparseable", `No se pudo leer la estructura del guion "${scriptId}".`);

  const takes = takesDir ? await findTakes(takesDir) : [];
  const manifest = buildEditManifest({ script: { ...parsed, ctaType: row.ctaType }, scriptId, takes, now });

  const dir = join(outRoot, scriptId);
  await mkdir(dir, { recursive: true });
  const manifestPath = join(dir, "manifest.json");
  const scriptPath = join(dir, "guion.md");
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  await writeFile(scriptPath, row.bodyMd, "utf8");
  return { manifestPath, scriptPath, takesFound: takes.length, manifest };
}
