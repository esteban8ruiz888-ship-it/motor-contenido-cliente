import { readFile } from "node:fs/promises";
import type { Interval } from "./interval.ts";
import { CUT_DEFAULTS } from "./params.ts";
import type { CutParams } from "./params.ts";
import type { RunProcess } from "./proc.ts";

export interface EnergyWindows {
  windowMs: number;
  /** Window k starts at k * windowMs / 1000 seconds. Silent windows are floored at -100 dB. */
  db: number[];
}

export function buildExtractAudioArgs(input: string, wav: string): string[] {
  return ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", input, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "wav", wav];
}

/** Reads a PCM 16-bit WAV with any number of channels, walking its chunks (tolerates LIST and other chunks before the data). */
export function parseWav16Channels(buf: Buffer): { sampleRate: number; channels: Int16Array[] } {
  if (buf.length < 12 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("El audio extraído no es un WAV válido.");
  }
  let pos = 12;
  let sampleRate = 0;
  let nCh = 0;
  while (pos + 8 <= buf.length) {
    const id = buf.toString("ascii", pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === "fmt ") {
      const format = buf.readUInt16LE(body);
      nCh = buf.readUInt16LE(body + 2);
      sampleRate = buf.readUInt32LE(body + 4);
      const bits = buf.readUInt16LE(body + 14);
      if (format !== 1 || bits !== 16) throw new Error("El audio extraído debe ser PCM de 16 bits.");
      if (nCh < 1) throw new Error("El audio extraído no tiene canales.");
    } else if (id === "data") {
      if (nCh === 0) throw new Error("El WAV no tiene la descripción del formato antes de los datos.");
      const end = Math.min(body + size, buf.length);
      const frames = Math.floor((end - body) / (2 * nCh));
      const channels = Array.from({ length: nCh }, () => new Int16Array(frames));
      for (let f = 0; f < frames; f++) {
        for (let c = 0; c < nCh; c++) channels[c]![f] = buf.readInt16LE(body + (f * nCh + c) * 2);
      }
      return { sampleRate, channels };
    }
    pos = body + size + (size % 2);
  }
  throw new Error("El WAV no trae datos de audio.");
}

/** Reads a PCM 16-bit mono WAV. */
export function parseWav16(buf: Buffer): { sampleRate: number; samples: Int16Array } {
  const { sampleRate, channels } = parseWav16Channels(buf);
  if (channels.length !== 1) throw new Error("El audio extraído debe ser mono.");
  return { sampleRate, samples: channels[0]! };
}

/** A PCM 16-bit mono WAV with a plain 44-byte header. */
export function encodeWav16(samples: Int16Array, sampleRate: number): Buffer {
  return encodeWav16Channels([samples], sampleRate);
}

/** A PCM 16-bit WAV with one or more channels (all the same length), interleaved, with a plain 44-byte header. */
export function encodeWav16Channels(channels: Int16Array[], sampleRate: number): Buffer {
  const nCh = channels.length;
  const frames = channels[0]?.length ?? 0;
  const bytes = frames * nCh * 2;
  const buf = Buffer.alloc(44 + bytes);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + bytes, 4);
  buf.write("WAVEfmt ", 8, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(nCh, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2 * nCh, 28);
  buf.writeUInt16LE(2 * nCh, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(bytes, 40);
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < nCh; c++) buf.writeInt16LE(channels[c]![f] ?? 0, 44 + (f * nCh + c) * 2);
  }
  return buf;
}

export function energyWindows(samples: Int16Array, sampleRate: number, windowMs = CUT_DEFAULTS.windowMs): EnergyWindows {
  const size = Math.max(1, Math.round((sampleRate * windowMs) / 1000));
  const db: number[] = [];
  for (let start = 0; start < samples.length; start += size) {
    const end = Math.min(start + size, samples.length);
    let sum = 0;
    for (let i = start; i < end; i++) sum += (samples[i] as number) ** 2;
    const rms = Math.sqrt(sum / (end - start));
    db.push(rms === 0 ? -100 : Math.max(-100, 20 * Math.log10(rms / 32768)));
  }
  return { windowMs, db };
}

export function buildSilenceDetectArgs(wav: string, p: Pick<CutParams, "noiseDb" | "pauseMinS"> = CUT_DEFAULTS): string[] {
  return ["-nostdin", "-hide_banner", "-i", wav, "-af", `silencedetect=noise=${p.noiseDb}dB:d=${p.pauseMinS}`, "-f", "null", "-"];
}

export function parseSilenceDetect(stderr: string, durationS: number): Interval[] {
  const out: Interval[] = [];
  let open: number | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const start = /silence_start:\s*(-?[\d.]+)/.exec(line);
    const end = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (start) open = Math.max(0, Number(start[1]));
    else if (end && open !== null) {
      out.push({ inicio: open, fin: Math.min(durationS, Number(end[1])) });
      open = null;
    }
  }
  if (open !== null && open < durationS) out.push({ inicio: open, fin: durationS });
  return out;
}

export async function analyzeAudio(a: {
  run: RunProcess;
  ffmpegBin: string;
  input: string;
  wav: string;
  durationS: number;
  params?: CutParams;
}): Promise<{ energy: EnergyWindows; silences: Interval[]; samples: Int16Array; sampleRate: number }> {
  const params = a.params ?? CUT_DEFAULTS;
  await a.run(a.ffmpegBin, buildExtractAudioArgs(a.input, a.wav));
  const { sampleRate, samples } = parseWav16(await readFile(a.wav));
  const energy = energyWindows(samples, sampleRate, params.windowMs);
  const { stderr } = await a.run(a.ffmpegBin, buildSilenceDetectArgs(a.wav, params));
  return { energy, silences: parseSilenceDetect(stderr, a.durationS), samples, sampleRate };
}
