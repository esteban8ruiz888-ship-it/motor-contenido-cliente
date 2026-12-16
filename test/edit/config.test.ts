import { describe, expect, it } from "vitest";
import { editConfigFromEnv, withEstiloPath } from "../../src/edit/config.ts";

describe("editConfigFromEnv", () => {
  it("valores por defecto", () => {
    expect(editConfigFromEnv({})).toEqual({
      ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", whisperBin: "whisper-cli",
      modelPath: "data/models/ggml-base.bin", language: "es", outRoot: "out/edit", tmpDir: "data/tmp",
      dtwPreset: "base", estiloPath: "brand/estilo-video.json", fontRoots: ["brand/recursos/fuentes", "assets/fonts"],
      hyperframesBin: undefined,
    });
  });
  it("respeta las variables de entorno", () => {
    const c = editConfigFromEnv({ FFMPEG_BIN: "C:\\ff\\ffmpeg.exe", FFPROBE_BIN: "fp", WHISPER_LANG: "en", WHISPER_BIN: "x", WHISPER_MODEL: "m.bin" });
    expect(c).toMatchObject({ ffmpegBin: "C:\\ff\\ffmpeg.exe", ffprobeBin: "fp", language: "en", whisperBin: "x", modelPath: "m.bin" });
  });
  it("deduce el preset de DTW del modelo, y WHISPER_DTW lo cambia o lo apaga", () => {
    expect(editConfigFromEnv({ WHISPER_MODEL: "x/ggml-small.bin" }).dtwPreset).toBe("small");
    expect(editConfigFromEnv({ WHISPER_MODEL: "x/ggml-small.bin", WHISPER_DTW: "off" }).dtwPreset).toBeNull();
    expect(editConfigFromEnv({ WHISPER_MODEL: "x/ggml-small.bin", WHISPER_DTW: "medium" }).dtwPreset).toBe("medium");
    expect(editConfigFromEnv({ WHISPER_MODEL: "x/mi-modelo.bin" }).dtwPreset).toBeNull();
  });
  it("HYPERFRAMES_BIN llega como hyperframesBin", () => {
    expect(editConfigFromEnv({ HYPERFRAMES_BIN: "/opt/hf" }).hyperframesBin).toBe("/opt/hf");
  });
  it("withEstiloPath cambia solo la ruta del estilo", () => {
    const c = editConfigFromEnv({});
    expect(withEstiloPath(c, "/tmp/otro.json")).toEqual({ ...c, estiloPath: "/tmp/otro.json" });
    expect(withEstiloPath(c, undefined)).toEqual(c);
    expect(c.estiloPath).toBe("brand/estilo-video.json");
  });
});
