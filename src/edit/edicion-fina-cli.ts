import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { leerTiposTomas } from "./apoyo-pass.ts";
import type { TomaApoyo } from "./apoyo-plan.ts";
import { editConfigFromEnv, withEstiloPath } from "./config.ts";
import { folderOf } from "./cut-pass.ts";
import { aplicarCambios, cargarContexto, tomarPedido } from "./edicion-fina.ts";
import { crearPasosFinos, rehacerFino } from "./edicion-fina-run.ts";
import { resolveHyperframes } from "./hyperframes.ts";
import { readAprobacion } from "./graphics-pass.ts";
import { registrarEstiloUsado } from "./nota-flow.ts";
import { createRunProcess } from "./proc.ts";
import { probeTake } from "./probe.ts";

/** `pnpm run edit <id> --fino`: applies the request the review screen left and draws again only what it touched. */
export async function correrFino(a: { scriptId: string; estilo?: string; log?: (t: string) => void }): Promise<void> {
  const say = a.log ?? ((t: string) => console.log(t));
  const config = withEstiloPath(editConfigFromEnv(), a.estilo);
  const dir = folderOf(config, a.scriptId);
  const pedido = await tomarPedido(dir);
  if (!pedido) throw new Error("No hay ningún cambio esperando. Vuelve a la pantalla de revisar y hazlo otra vez.");
  const run = createRunProcess();
  const ctx = await cargarContexto(dir, config.estiloPath);
  let tomasApoyo: TomaApoyo[] | undefined;
  if (pedido.cambios.some((c) => c.tipo === "apoyo")) {
    const tipos = (await leerTiposTomas(dir)).filter((t) => t.tipo === "apoyo");
    tomasApoyo = [];
    for (const t of tipos) tomasApoyo.push({ archivo: t.archivo, duracionS: (await probeTake({ run, ffprobeBin: config.ffprobeBin, path: t.archivo })).duracionVideoS });
  }
  const aprob = await readAprobacion(dir);
  const r = await aplicarCambios(ctx, pedido.cambios, { ...(tomasApoyo ? { tomasApoyo } : {}), gancho: aprob?.gancho ?? null });
  if (!r.ok) throw new Error(`No pude hacer el cambio:\n${r.errores.map((e) => `- ${e}`).join("\n")}`);
  await r.escribir();
  const isFile = (p: string) => {
    try {
      return statSync(p).isFile();
    } catch {
      return false;
    }
  };
  const readText = (p: string) => {
    try {
      return readFileSync(p, "utf8");
    } catch {
      return null;
    }
  };
  const tool = resolveHyperframes({ platform: process.platform, env: process.env, nodeBin: process.execPath, isFile, readText });
  const pasos = crearPasosFinos({ run, config, now: () => new Date(), tool, platform: process.platform, scriptId: a.scriptId });
  await rehacerFino({ dir, desde: r.desde, now: () => new Date(), pasos, aviso: say });
  if (a.estilo) {
    await registrarEstiloUsado({ config, scriptId: a.scriptId, nombre: basename(a.estilo).replace(/\.json$/i, ""), ruta: a.estilo, now: new Date() }).catch(() => undefined);
  }
  say("Listo: el video quedó con tu cambio. Revísalo en el panel.");
}
