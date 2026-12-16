import { describe, expect, it } from "vitest";
import {
  analyzeAudio, buildExtractAudioArgs, buildSilenceDetectArgs, encodeWav16, encodeWav16Channels, energyWindows, parseSilenceDetect, parseWav16, parseWav16Channels,
} from "../../src/edit/audio.ts";
import { writeFileSync } from "node:fs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeRunProcess } from "../../src/edit/fake-proc.ts";
import { energyFrom, makeWav16k } from "./helpers.ts";

describe("WAV y energía", () => {
  const wav = makeWav16k(2, [{ inicio: 0.5, fin: 1.0 }]);
  it("parseWav16 y energyWindows", () => {
    const { sampleRate, samples } = parseWav16(wav);
    expect(sampleRate).toBe(16000);
    expect(samples.length).toBe(32000);
    const e = energyWindows(samples, sampleRate, 50);
    expect(e.db.length).toBe(40);
    expect(e.db[0]).toBe(-100);
    expect(e.db[10]).toBeCloseTo(-12, 0);
    expect(e.db[20]).toBe(-100);
  });
  it("tolera un chunk LIST antes de data", () => {
    const list = Buffer.concat([Buffer.from("LIST"), Buffer.from([4, 0, 0, 0]), Buffer.from("abcd")]);
    const withList = Buffer.concat([wav.subarray(0, 36), list, wav.subarray(36)]);
    expect(parseWav16(withList).samples.length).toBe(32000);
  });
  it("rechaza audio que no es mono", () => {
    const stereo = Buffer.from(wav);
    stereo.writeUInt16LE(2, 22);
    expect(() => parseWav16(stereo)).toThrow(/mono/);
  });
});

describe("silencedetect", () => {
  it("empareja inicio y fin", () => {
    const err = "[silencedetect @ 0x1] silence_start: 1.2\n[silencedetect @ 0x1] silence_end: 2.0 | silence_duration: 0.8\n";
    expect(parseSilenceDetect(err, 10)).toEqual([{ inicio: 1.2, fin: 2.0 }]);
  });
  it("recorta inicio negativo y cierra el silencio final", () => {
    const err = "silence_start: -0.0014\nsilence_end: 0.9 | silence_duration: 0.9\nsilence_start: 8.5\n";
    expect(parseSilenceDetect(err, 10)).toEqual([{ inicio: 0, fin: 0.9 }, { inicio: 8.5, fin: 10 }]);
  });
  it("sin silencios", () => expect(parseSilenceDetect("size=N/A time=00:00:10 bitrate=N/A", 10)).toEqual([]));
});

describe("argumentos", () => {
  it("silencedetect", () => expect(buildSilenceDetectArgs("a.wav")).toContain("silencedetect=noise=-35dB:d=0.4"));
  it("extraer audio", () => {
    const a = buildExtractAudioArgs("toma.MOV", "t.wav");
    expect(a).toEqual(expect.arrayContaining(["-vn", "-ac", "1", "-ar", "16000"]));
    expect(a[a.length - 1]).toBe("t.wav");
  });
});

describe("analyzeAudio", () => {
  it("extrae el wav y luego mide silencios, en ese orden", async () => {
    const dir = mkdtempSync(join(tmpdir(), "audio-"));
    try {
      const wavPath = join(dir, "t.wav");
      const { run, calls } = createFakeRunProcess(({ args }) => {
        if (args.includes("-ar")) {
          writeFileSync(args[args.length - 1] as string, makeWav16k(2, [{ inicio: 0.5, fin: 1.0 }]));
          return;
        }
        if (args.some((x) => x.startsWith("silencedetect"))) {
          return { stdout: "", stderr: "silence_start: 1.0\nsilence_end: 2.0 | silence_duration: 1.0\n" };
        }
      });
      const r = await analyzeAudio({ run, ffmpegBin: "ffmpeg", input: "toma.mp4", wav: wavPath, durationS: 2 });
      expect(calls).toHaveLength(2);
      expect(calls[0]?.args).toContain("-ar");
      expect(calls[1]?.args.some((x) => x.startsWith("silencedetect"))).toBe(true);
      expect(r.silences).toEqual([{ inicio: 1.0, fin: 2.0 }]);
      expect(r.energy.db[10]).toBeCloseTo(-12, 0);
      expect(r.energy.db.length).toBe(40);
      expect(r.samples.length).toBe(32000);
      expect(r.sampleRate).toBe(16000);
      expect(energyFrom(2, []).db.length).toBe(40);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("encodeWav16", () => {
  it("lo que se codifica se vuelve a leer igual", () => {
    const s = Int16Array.from([0, 1, -1, 32767, -32768, 123]);
    const back = parseWav16(encodeWav16(s, 16000));
    expect(back.sampleRate).toBe(16000);
    expect([...back.samples]).toEqual([...s]);
  });
  it("sin muestras es solo la cabecera de 44 bytes y se lee como cero muestras", () => {
    const buf = encodeWav16(new Int16Array(0), 16000);
    expect(buf.length).toBe(44);
    expect(parseWav16(buf).samples.length).toBe(0);
  });
});

describe("WAV de varios canales", () => {
  it("encodeWav16Channels y parseWav16Channels van y vuelven; parseWav16 sigue pidiendo mono", () => {
    const l = Int16Array.from([1, -2, 3]);
    const r = Int16Array.from([10, -20, 30]);
    const buf = encodeWav16Channels([l, r], 48000);
    const back = parseWav16Channels(buf);
    expect(back.sampleRate).toBe(48000);
    expect(back.channels.map((c) => Array.from(c))).toEqual([[1, -2, 3], [10, -20, 30]]);
    expect(() => parseWav16(buf)).toThrow("mono");
    const mono = parseWav16Channels(encodeWav16(l, 16000));
    expect(mono.channels.map((c) => Array.from(c))).toEqual([[1, -2, 3]]);
  });
});
