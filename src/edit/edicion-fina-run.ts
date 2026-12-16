/**
 * Draws again only what a fine edit touched, in order, without asking any model: the support takes, the captions, the
 * graphics (the plan on disk is kept, the hook the person chose too) and the sound. Each part is approved on the spot.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { approveApoyoPass, apoyoPorAprobar, runApoyoPass } from "./apoyo-pass.ts";
import { DESDE } from "./edicion-fina.ts";
import type { Desde } from "./edicion-fina.ts";
import type { EditConfig } from "./config.ts";
import { rm } from "node:fs/promises";
import { settleFinal } from "./final-output.ts";
import { approveGraphicsPass, approveGraphicsPlan, readAprobacion, runGraphicsPass } from "./graphics-pass.ts";
import type { GraphicsPassDeps } from "./graphics-pass.ts";
import { GraphicsPlanSchema } from "./graphics-plan.ts";
import type { HyperframesTool } from "./hyperframes.ts";
import type { RunProcess } from "./proc.ts";
import type { EditState } from "./schemas.ts";
import { approveSoundPass, runSoundPass } from "./sound-pass.ts";
import { readState, redo, writeState } from "./state.ts";
import { huellaGraficos, loadEstilo } from "./style.ts";
import { approveSubtitlePass, runSubtitlePass } from "./subtitle-pass.ts";
import { folderOf } from "./cut-pass.ts";

/** Marks the captions' plan as the person's own, so the pass keeps it instead of building a new one. */
export const HUELLA_FINA = "edicion-fina";

export interface PasosFinos {
  apoyo(): Promise<void>;
  subtitulos(): Promise<void>;
  graficos(gancho: number | null): Promise<void>;
  sonido(rehacer: boolean): Promise<void>;
}

/** Opens the state at `desde` without erasing any plan file; `FINAL.mp4` follows the highest part still approved. */
export async function reabrirDesde(dir: string, desde: Desde, now: Date): Promise<{ gancho: number | null }> {
  const antes = await readState(dir);
  if (!antes) throw new Error("Este video todavía no se editó.");
  const gancho = (await readAprobacion(dir))?.gancho ?? null;
  if (desde === "sonido") return { gancho };
  let despues: EditState;
  if (desde === "graficos") {
    despues = redo(antes, 4, now);
  } else {
    if (desde === "apoyo") await rm(join(dir, "apoyo-estado.json"), { force: true });
    const base = redo(antes, 4, now);
    despues = { ...base, pasadas: base.pasadas.map((p) => (p.numero === 3 ? { ...p, estado: "generada" as const, huellaPlan: HUELLA_FINA } : p)) };
  }
  await settleFinal(dir, antes, despues);
  await writeState(dir, despues);
  return { gancho };
}

export async function rehacerFino(a: { dir: string; desde: Desde; now: () => Date; pasos: PasosFinos; aviso?: (t: string) => void }): Promise<void> {
  const { gancho } = await reabrirDesde(a.dir, a.desde, a.now());
  const say = a.aviso ?? (() => undefined);
  for (const parte of DESDE.slice(DESDE.indexOf(a.desde))) {
    if (parte === "apoyo") {
      say("Pongo otra toma de la casa…");
      await a.pasos.apoyo();
    } else if (parte === "subtitulos") {
      say("Dibujo los subtítulos otra vez…");
      await a.pasos.subtitulos();
    } else if (parte === "graficos") {
      say("Dibujo las palabras grandes otra vez…");
      await a.pasos.graficos(gancho);
    } else {
      say("Pongo el sonido otra vez…");
      await a.pasos.sonido(a.desde === "sonido");
    }
  }
}

const SIN_CLAUDE = { runJson: async (): Promise<never> => { throw new Error("La edición fina no usa Claude."); } };

export function crearPasosFinos(d: { run: RunProcess; config: EditConfig; now: () => Date; tool: HyperframesTool; platform: NodeJS.Platform; scriptId: string; muestrearLuma?: GraphicsPassDeps["muestrearLuma"] }): PasosFinos {
  const { scriptId, config, now } = d;
  const dir = folderOf(config, scriptId);
  return {
    async apoyo() {
      const estilo = (await loadEstilo(config.estiloPath)).estilo;
      await runApoyoPass({ run: d.run, runner: SIN_CLAUDE, config, now, estilo }, { scriptId });
      if (await apoyoPorAprobar(dir)) await approveApoyoPass({ config, now }, { scriptId });
    },
    async subtitulos() {
      await runSubtitlePass({ run: d.run, config, now, tool: d.tool, platform: d.platform }, { scriptId });
      await approveSubtitlePass({ config, now }, { scriptId });
    },
    async graficos(gancho) {
      // The plan on disk stays: only its fingerprints are brought up to date.
      const conservar: NonNullable<GraphicsPassDeps["proponer"]> = async (a) => {
        const actual = GraphicsPlanSchema.parse(JSON.parse(await readFile(join(dir, "plan-graficos.json"), "utf8")));
        return { plan: { ...actual, palabrasHuella: a.huellas.palabras, subtitulosHuella: a.huellas.subtitulos, estiloHuella: huellaGraficos(a.estilo) }, avisos: [], claude: false };
      };
      const deps: GraphicsPassDeps = { run: d.run, config, now, tool: d.tool, platform: d.platform, runner: SIN_CLAUDE, proponer: conservar, sinCritico: true, ...(d.muestrearLuma ? { muestrearLuma: d.muestrearLuma } : {}) };
      await runGraphicsPass(deps, { scriptId });
      const plan = GraphicsPlanSchema.parse(JSON.parse(await readFile(join(dir, "plan-graficos.json"), "utf8")));
      const g = plan.piezas.find((p) => p.tipo === "gancho-apilado");
      const n = g && g.tipo === "gancho-apilado" ? g.opciones.length : 0;
      await approveGraphicsPlan({ config, now }, { scriptId, ...(n > 0 ? { gancho: Math.min(Math.max(gancho ?? 1, 1), n) } : {}) });
      await runGraphicsPass(deps, { scriptId });
      await approveGraphicsPass({ config, now }, { scriptId });
    },
    async sonido(rehacer) {
      await runSoundPass({ run: d.run, config, now }, { scriptId, rehacer });
      await approveSoundPass({ config, now }, { scriptId });
    },
  };
}
