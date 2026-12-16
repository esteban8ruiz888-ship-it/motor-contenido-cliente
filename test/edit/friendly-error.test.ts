import { describe, expect, it } from "vitest";
import { ApoyoInvalidoError, ApoyoNoGeneradoError, CutsNotApprovedForApoyoError } from "../../src/edit/apoyo-pass.ts";
import { IdiomaDistintoError } from "../../src/edit/run-transcriber.ts";
import { InvalidPlanError, NoSpeechError, VacioEnVozError, VozFaltanteError } from "../../src/edit/cut-pass.ts";
import { describeEditError } from "../../src/edit/friendly-error.ts";
import { ChooseHookError, GraphicsPlanInvalidError, GraphicsPlanNotApprovedError, SubtitlesNotApprovedError } from "../../src/edit/graphics-pass.ts";
import { ProcessError } from "../../src/edit/proc.ts";
import { BudgetExceededError, InvalidOutputError } from "../../src/runner/errors.ts";

const enoent = (path: string) => Object.assign(new Error(`ENOENT: no such file or directory, open '${path}'`), { code: "ENOENT", path });

describe("describeEditError", () => {
  it("los errores de la pasada de gráficos dicen su propio mensaje", () => {
    for (const e of [new GraphicsPlanInvalidError(["a", "b"]), new GraphicsPlanNotApprovedError("g1"), new SubtitlesNotApprovedError("g1"), new ChooseHookError(3)]) {
      expect(describeEditError(e)).toBe(e.message);
    }
    expect(new GraphicsPlanInvalidError(["a"]).message).toBe("El plan de gráficos no es válido:\n- a");
    expect(new GraphicsPlanNotApprovedError("g1").message).toBe("Primero aprueba el plan de gráficos: pnpm run edit g1 --aprobar --gancho N.");
    expect(new SubtitlesNotApprovedError("g1").message).toBe("Primero aprueba los subtítulos: pnpm run edit g1 --aprobar.");
    expect(new ChooseHookError(3).message).toBe("Hay 3 ganchos: elige uno con --gancho 1, 2 o 3.");
  });
  it("los errores de las tomas de apoyo dicen su propio mensaje", () => {
    for (const e of [new ApoyoInvalidoError(["a", "b"]), new ApoyoNoGeneradoError(), new CutsNotApprovedForApoyoError("g1")]) expect(describeEditError(e)).toBe(e.message);
    expect(new ApoyoInvalidoError(["a"]).message).toBe("El plan de tomas de apoyo no es válido:\n- a");
  });
  it("deja pasar los mensajes ya escritos para la persona", () => {
    expect(describeEditError(new NoSpeechError())).toBe(new NoSpeechError().message);
    expect(describeEditError(new IdiomaDistintoError("es", "en"))).toBe(new IdiomaDistintoError("es", "en").message);
    // with several takes the person is told what to do about it, in plain words (no file names, no commands)
    const varias = describeEditError(new NoSpeechError(true));
    expect(varias).toMatch(/ninguna de las tomas/);
    expect(varias).toMatch(/«Hablando»/);
    expect(varias).not.toMatch(/pnpm|json/i);
    expect(describeEditError(new InvalidPlanError(["a"]))).toContain("El plan de cortes no es válido");
    const vacio = new VacioEnVozError([{ inicio: 4.04, fin: 4.8 }]);
    expect(vacio.message).toContain("en el segundo 4,0");
    expect(describeEditError(vacio)).toBe(vacio.message);
    const conPalabra = new VacioEnVozError([{ inicio: 4.04, fin: 4.8 }], "casa");
    expect(conPalabra.message).toContain("«casa»");
    expect(conPalabra.message).toContain("no la puedo cortar");
    expect(describeEditError(new VozFaltanteError())).toBe(new VozFaltanteError().message);
  });
  it("límite diario de Claude", () => {
    expect(describeEditError(new BudgetExceededError(5, 5))).toMatch(/límite diario/);
  });
  it("un programa externo que falla se explica sin volcar la pila", () => {
    const m = describeEditError(new ProcessError("ffmpeg falló (código 1): Invalid data", { code: 1 }));
    expect(m).toContain("ffmpeg falló");
    expect(m).not.toMatch(/\n\s+at /);
  });
  it("se perdieron palabras", () => {
    const m = describeEditError(new Error("Se perdieron 2 de 8 palabras al cortar: «a», «b»."));
    expect(m).toContain("Se perdieron 2 de 8 palabras");
  });
  it("estado.json dañado", () => {
    const m = describeEditError(new Error("estado.json está dañado: x. Bórralo para empezar de nuevo."));
    expect(m).toContain("estado.json está dañado");
  });
  it("falta plan-cortes.json (ENOENT crudo)", () => {
    const m = describeEditError(enoent("/x/g1/plan-cortes.json"));
    expect(m).toMatch(/plan-cortes\.json/);
    expect(m).toMatch(/pnpm run edit/);
    expect(m).not.toMatch(/ENOENT/);
  });
  it("otro archivo que falta", () => {
    expect(describeEditError(enoent("/x/g1/words.original.json"))).not.toMatch(/ENOENT/);
  });
  it("sesión de Claude vencida: dice cómo volver a entrar", () => {
    const m = describeEditError(new Error("claude CLI failed with exit code 1: Invalid API key · Please run /login"));
    expect(m).toContain("claude auth login");
  });
  it("Claude falla por otra causa: lo dice sin jerga", () => {
    const m = describeEditError(new Error("claude CLI failed with exit code 1: boom"));
    expect(m).toMatch(/Claude/);
    expect(m).toContain("boom");
    expect(m).not.toContain("claude auth login");
  });
  it("cualquier otra cosa: mensaje corto, nunca una pila", () => {
    const e = new Error("algo raro");
    expect(describeEditError(e)).toContain("algo raro");
    expect(describeEditError(e)).not.toMatch(/\bat \S+ \(/);
    expect(describeEditError("texto")).toContain("texto");
    expect(describeEditError(new InvalidOutputError("x"))).toMatch(/Claude/);
  });
});

import { InvalidTransitionError } from "../../src/edit/state.ts";
import { CutsNotApprovedError, HyperframesNotReadyError, InvalidSubtitlePlanError, WordsTooOldError } from "../../src/edit/subtitle-pass.ts";

describe("describeEditError: subtítulos", () => {
  it("cada error nuevo dice su propio mensaje, sin pila ni inglés", () => {
    expect(describeEditError(new CutsNotApprovedError("g1"))).toBe("Primero aprueba los cortes: pnpm run edit g1 --aprobar.");
    expect(describeEditError(new WordsTooOldError("g1"))).toContain("pnpm run edit g1 --pasada 1");
    const m = describeEditError(new InvalidSubtitlePlanError(["muestra una cifra que no dijiste"]));
    expect(m).toContain("El plan de subtítulos no es válido");
    expect(m).toContain("cifra");
    expect(m).not.toMatch(/\n\s+at /);
  });
  it("HyperFrames sin instalar imprime la razón con el comando", () => {
    const reason = "Para los subtítulos necesito HyperFrames. Instálalo con: npm install -g hyperframes@0.9.67 (te pido permiso antes de instalarlo).";
    expect(describeEditError(new HyperframesNotReadyError(reason))).toBe(reason);
  });
  it("una transición no permitida se explica tal cual", () => {
    expect(describeEditError(new InvalidTransitionError(3, "El plan cambió después de validarlo."))).toBe("El plan cambió después de validarlo.");
  });
});

import { GraphicsNotApprovedError, MasterNotMetError, SoundInputsChangedError, SoundPlanInvalidError } from "../../src/edit/sound-pass.ts";
import { MusicReadError, NoVoiceError, VoiceTooQuietError } from "../../src/edit/sound-render.ts";

describe("describeEditError: sonido", () => {
  it("cada error de la pasada 5 da su propio mensaje, sin inglés", () => {
    for (const err of [
      new GraphicsNotApprovedError("s1"),
      new SoundPlanInvalidError(["El efecto de 2.487 s y el de 2.787 s suenan encima: separa al menos 0.7 s."]),
      new MasterNotMetError("s1", ["El pico quedó alto."]),
      new SoundInputsChangedError("s1"),
      new NoVoiceError(),
      new MusicReadError("/x/tema.mp3"),
    ]) {
      expect(describeEditError(err)).toBe(err.message);
    }
    expect(describeEditError(new SoundPlanInvalidError(["a 2.787 s"]))).toContain("2.787 s");
    expect(describeEditError(new MusicReadError("/x/tema.mp3"))).toContain("tema.mp3");
  });
  it("la voz bajita con coma decimal", () => {
    expect(describeEditError(new VoiceTooQuietError(-36.04, 22.04, -14))).toBe(
      "La voz está muy bajita (−36 LUFS): para llegar a −14 habría que subirla 22 dB y se oiría el ruido de fondo. Graba más cerca del micrófono o sube el volumen de entrada, y vuelve a empezar desde los cortes.",
    );
    expect(describeEditError(new VoiceTooQuietError(-35.46, 21.46, -14))).toContain("(−35,5 LUFS)");
    expect(describeEditError(new VoiceTooQuietError(-35.46, 21.46, -14))).toContain("subirla 21,5 dB");
  });
  it("la voz bajita nombra el volumen que pide el estilo, no siempre −14", () => {
    const msg = describeEditError(new VoiceTooQuietError(-36, 20, -16));
    expect(msg).toContain("para llegar a −16 habría que subirla 20 dB");
    expect(msg).not.toContain("−14");
  });
});

describe("describeEditError: el recorte", () => {
  it("los cuatro errores del recorte dicen su mensaje, sin pila ni inglés", async () => {
    const { MateInvalidError, ReopensLaterPassesError } = await import("../../src/edit/matte-pass.ts");
    const { MatteNotApprovedError } = await import("../../src/edit/graphics-pass.ts");
    const { SegmenterUnavailableError } = await import("../../src/edit/segmenter.ts");
    const errs = [
      new MateInvalidError(["el recorte tiene 10 cuadros y el video 12"]),
      new ReopensLaterPassesError(),
      new MatteNotApprovedError("s1"),
      new SegmenterUnavailableError("Para poner texto detrás de la cabeza necesito un programa que recorte a la persona."),
    ];
    for (const e of errs) {
      const m = describeEditError(e);
      expect(m).toBe(e.message);
      expect(m).not.toMatch(/\bat \w|Error:|undefined/);
    }
  });
});

describe("errores de notas y estilos", () => {
  it("dicen su propio mensaje completo (también los de varias líneas)", async () => {
    const { NotaNoExisteError, NotasDanadasError } = await import("../../src/edit/notas.ts");
    const { ReglaNoExisteError } = await import("../../src/edit/reglas.ts");
    const { EstiloNombreError, EstiloNoExisteError, EstiloYaExisteError } = await import("../../src/edit/estilos.ts");
    const { CambioDeEstiloError, SinVideoError, AjusteNoAplicadoError } = await import("../../src/edit/nota-flow.ts");
    for (const e of [
      new NotaNoExisteError("a"), new NotasDanadasError("b"), new ReglaNoExisteError("c"), new EstiloNombreError("d"), new EstiloNoExisteError("e"),
      new EstiloYaExisteError("f"), new CambioDeEstiloError("línea uno\nlínea dos"), new SinVideoError("v1"), new AjusteNoAplicadoError("g"),
    ]) {
      expect(describeEditError(e)).toBe(e.message);
    }
  });
});
