import { AnimadoManifiestoSchema } from "../carousel/animado/animar.ts";

export interface VideoLamina {
  n: number;
  label: string;
  /** null when the slide has no video (it failed) or the manifest names a file it should not. */
  url: string | null;
}

/** Only the names the orchestrator writes: `slide-NN.mp4`, and only for the slide's own number. */
export const NOMBRE_MP4 = /^slide-(\d{2})\.mp4$/;

/** The animated slides of a manifest, in order, with plain labels. Anything malformed gives no list or no URL. */
export function videosDeManifiesto(json: unknown, prefijo: string): VideoLamina[] {
  const m = AnimadoManifiestoSchema.safeParse(json);
  if (!m.success) return [];
  return [...m.data.laminas]
    .sort((a, b) => a.n - b.n)
    .map((l) => {
      const ok = l.error === null && l.archivo !== null && NOMBRE_MP4.exec(l.archivo)?.[1] === String(l.n).padStart(2, "0");
      const label = l.error !== null ? `Lámina ${l.n} · no se pudo animar: ${l.error}` : l.diseno === "fija" ? `Lámina ${l.n} · imagen fija: ${l.motivoFija ?? "sin animación"}` : `Lámina ${l.n} · animada`;
      return { n: l.n, label, url: ok ? `${prefijo}${encodeURIComponent(l.archivo!)}` : null };
    });
}
