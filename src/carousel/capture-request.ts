import { MAX_CAPTURE_REQUEST_CHARS } from "./schema.ts";

/** The capture the model asked the owner for ("Mándame esta captura"), read from a carousel's stored slidesJson; null when there is none. */
export function captureRequestOf(slidesJson: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(slidesJson);
  } catch {
    return null;
  }
  const value = (parsed as { captureRequest?: unknown } | null)?.captureRequest;
  if (typeof value !== "string") return null;
  const text = value.trim().slice(0, MAX_CAPTURE_REQUEST_CHARS).trim();
  return text === "" ? null : text;
}

/** The one Spanish line the owner sees on the panel and in the daily report. */
export function captureRequestLine(request: string): string {
  return `Para que este carrusel quede mejor, mándame: ${request.trim().replace(/[.\s]+$/, "")}. Tapa nombres y teléfonos de tus clientes.`;
}
