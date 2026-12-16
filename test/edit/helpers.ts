/** Builds the JSON ffprobe prints for a take. */
export function probeJson(o: { w?: number; h?: number; rotation?: number; duration?: number; audio?: boolean; fps?: string; videoDuration?: number; audioStart?: number } = {}): string {
  const { w = 1080, h = 1920, rotation, duration = 10, audio = true, fps = "30/1", videoDuration, audioStart } = o;
  const video: Record<string, unknown> = { codec_type: "video", width: w, height: h, avg_frame_rate: fps };
  if (videoDuration !== undefined) video.duration = String(videoDuration);
  if (rotation !== undefined) video.side_data_list = [{ side_data_type: "Display Matrix", rotation }];
  const streams: Record<string, unknown>[] = [video];
  if (audio) streams.push({ codec_type: "audio", channels: 2, ...(audioStart !== undefined ? { start_time: String(audioStart) } : {}) });
  return JSON.stringify({ streams, format: { duration: String(duration) } });
}

import type { Interval } from "../../src/edit/interval.ts";
import { encodeWav16Channels } from "../../src/edit/audio.ts";
import type { EnergyWindows } from "../../src/edit/audio.ts";

/** A valid 16 kHz mono 16-bit WAV (44-byte header): amplitude 8000 inside `loud`, silence elsewhere. */
export function makeWav16k(durationS: number, loud: Interval[]): Buffer {
  const rate = 16000;
  const n = Math.round(durationS * rate);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    if (loud.some((l) => t >= l.inicio && t < l.fin)) buf.writeInt16LE(8000, 44 + i * 2);
  }
  return buf;
}

/** The 48 kHz stereo decode `ensamblar` asks for: the same constant-amplitude voice in both channels inside `loud` (amplitude 8000), silence elsewhere. */
export function makeWav48kStereo(durationS: number, loud: Interval[]): Buffer {
  const rate = 48000;
  const n = Math.round(durationS * rate);
  const x = new Int16Array(n);
  for (let i = 0; i < n; i++) if (loud.some((l) => i / rate >= l.inicio && i / rate < l.fin)) x[i] = 8000;
  return encodeWav16Channels([x, x], rate);
}

/** Energy windows as the analyzer would report them: -12 dB inside `loud`, -60 dB elsewhere. */
export function energyFrom(durationS: number, loud: Interval[], windowMs = 50): EnergyWindows {
  const count = Math.ceil((durationS * 1000) / windowMs);
  const db = Array.from({ length: count }, (_, k) => {
    const t = (k * windowMs) / 1000;
    return loud.some((l) => t >= l.inicio && t < l.fin) ? -12 : -60;
  });
  return { windowMs, db };
}

import { writeFileSync } from "node:fs";
import { createFakeRunProcess } from "../../src/edit/fake-proc.ts";
import type { FakeCall } from "../../src/edit/fake-proc.ts";

/**
 * A fake process runner that behaves like ffprobe/ffmpeg for one take: answers ffprobe with `probeJson`,
 * writes a WAV when asked to extract audio, returns `silenceStderr` for silencedetect, and records
 * (without writing anything) the calls that render the cut.
 */
export function routeFake(opts: { durationS: number; loud: Interval[]; silenceStderr: string; audio?: boolean; /** What the 48 kHz decode of the take (the voice) has, when it differs from what the 16 kHz analysis hears: background talk, for instance. */ vozLoud?: Interval[] }) {
  const fake = createFakeRunProcess((call: FakeCall) => {
    const { args } = call;
    if (args.includes("-show_streams")) return { stdout: probeJson({ duration: opts.durationS, audio: opts.audio ?? true }), stderr: "" };
    if (args.includes("48000") && args.includes("pcm_s16le")) {
      writeFileSync(args[args.length - 1] as string, makeWav48kStereo(opts.durationS, opts.vozLoud ?? opts.loud));
      return;
    }
    if (args.includes("-filter_complex")) {
      writeFileSync(args[args.length - 1] as string, "fake-video");
      return;
    }
    if (args.includes("-ar")) {
      writeFileSync(args[args.length - 1] as string, makeWav16k(opts.durationS, opts.loud));
      return;
    }
    if (args.some((a) => a.startsWith("silencedetect"))) return { stdout: "", stderr: opts.silenceStderr };
  });
  // `ensamblar` also renders with a filter graph (video only, no WAV of the cut voice): that one is the join, not the cut.
  const esUnion = (c: FakeCall) => (c.args[c.args.indexOf("-filter_complex") + 1] as string).includes(":a=0[v]") && !c.args.some((a) => a.includes("voz-cortada"));
  const renders = () => fake.calls.filter((c) => c.args.includes("-filter_complex") && !esUnion(c));
  const unionRenders = () => fake.calls.filter((c) => c.args.includes("-filter_complex") && esUnion(c));
  const filterOf = (c: FakeCall) => c.args[c.args.indexOf("-filter_complex") + 1] as string;
  return { ...fake, renders, unionRenders, filterOf };
}

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { newState, writeState } from "../../src/edit/state.ts";

/**
 * A script folder as it is after pasada 1 was approved: `estado.json` (pasada 1 «aprobada»), a tiny fake
 * `cortado.mp4` and a valid `words.json` that carries `metodo`.
 */
export async function stateWithCutsApproved(
  dir: string,
  words: { texto: string; inicio: number; fin: number }[],
  o: { duracionS?: number; ancho?: number; alto?: number; metodo?: "dtw+energia" | "proporcional+energia" | null } = {},
): Promise<void> {
  const duracionS = o.duracionS ?? Math.max(10, ...words.map((w) => w.fin + 1));
  const now = new Date("2026-12-08T12:00:00.000Z");
  const base = newState({ scriptId: "g1", toma: { archivo: "toma.mp4", duracionS, ancho: o.ancho ?? 1080, alto: o.alto ?? 1920, tieneAudio: true }, now });
  const first = base.pasadas[0]!;
  const state = { ...base, pasadas: base.pasadas.map((p) => (p.numero === 1 ? { ...first, estado: "aprobada" as const, actualizado: now.toISOString(), huellaPlan: "x", archivos: ["words.json"] } : p)) };
  await mkdir(dir, { recursive: true });
  await writeState(dir, state);
  await writeFile(join(dir, "cortado.mp4"), "fake-cut");
  const file: Record<string, unknown> = {
    version: 1,
    linea: "cortado",
    duracionS,
    idioma: "es",
    palabras: words.map((w, i) => ({ i, texto: w.texto, inicio: w.inicio, fin: w.fin, origen: { i, inicio: w.inicio, fin: w.fin } })),
  };
  if (o.metodo !== null) file.metodo = o.metodo ?? "dtw+energia";
  await writeFile(join(dir, "words.json"), `${JSON.stringify(file, null, 2)}\n`);
}
