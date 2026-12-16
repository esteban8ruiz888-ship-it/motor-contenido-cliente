import { basename } from "node:path";
import { ApoyoInvalidoError, ApoyoNoGeneradoError, CutsNotApprovedForApoyoError } from "./apoyo-pass.ts";
import { ArnesFalloError } from "./audio-arnes.ts";
import { BudgetExceededError, InvalidOutputError } from "../runner/errors.ts";
import { InvalidPlanError, NoSpeechError, TakeChangedError, UnsafeScriptIdError, VacioEnVozError, VozFaltanteError } from "./cut-pass.ts";
import { ChooseHookError, GraphicsPlanInvalidError, GraphicsPlanNotApprovedError, MatteNotApprovedError, SubtitlesNotApprovedError } from "./graphics-pass.ts";
import { CutsNotApprovedForMatteError, MateInvalidError, ReopensLaterPassesError } from "./matte-pass.ts";
import { SegmenterUnavailableError } from "./segmenter.ts";
import { UnsupportedTakeError } from "./probe.ts";
import { num1 } from "./cli-args.ts";
import { ProcessError } from "./proc.ts";
import { IdiomaDistintoError } from "./run-transcriber.ts";
import { GraphicsNotApprovedError, MasterNotMetError, SoundInputsChangedError, SoundPlanInvalidError } from "./sound-pass.ts";
import { MusicReadError, NoVoiceError, VoiceTooQuietError } from "./sound-render.ts";
import { InvalidTransitionError } from "./state.ts";
import { EstiloNoExisteError, EstiloNombreError, EstiloUsadoDanadoError, EstiloYaExisteError } from "./estilos.ts";
import { AjusteNoAplicadoError, CambioDeEstiloError, SinVideoError } from "./nota-flow.ts";
import { NotaNoExisteError, NotasDanadasError } from "./notas.ts";
import { ReglaNoExisteError } from "./reglas.ts";
import { StyleImportError } from "./style-import.ts";
import { CutsNotApprovedError, HyperframesNotReadyError, InvalidSubtitlePlanError, WordsTooOldError } from "./subtitle-pass.ts";

const LOGIN_HINT = /\/login|log ?in|expired|authenticat|unauthori[sz]ed|invalid api key|oauth|\b401\b/i;
const firstLine = (s: string) => (s.split("\n")[0] ?? s).trim().slice(0, 400);

/** Turns any error of the cut pass into a short message for the person (plain Spanish, never a stack trace). */
export function describeEditError(err: unknown): string {
  if (err instanceof BudgetExceededError) return "Llegaste al límite diario de llamadas a Claude; vuelve mañana o sube el límite.";
  if (
    err instanceof InvalidPlanError ||
    err instanceof ApoyoInvalidoError ||
    err instanceof ApoyoNoGeneradoError ||
    err instanceof CutsNotApprovedForApoyoError ||
    err instanceof NoSpeechError ||
    err instanceof IdiomaDistintoError ||
    err instanceof VacioEnVozError ||
    err instanceof VozFaltanteError ||
    err instanceof TakeChangedError ||
    err instanceof UnsupportedTakeError ||
    err instanceof UnsafeScriptIdError ||
    err instanceof CutsNotApprovedError ||
    err instanceof WordsTooOldError ||
    err instanceof InvalidSubtitlePlanError ||
    err instanceof HyperframesNotReadyError ||
    err instanceof InvalidTransitionError ||
    err instanceof StyleImportError ||
    err instanceof GraphicsPlanInvalidError ||
    err instanceof GraphicsPlanNotApprovedError ||
    err instanceof SubtitlesNotApprovedError ||
    err instanceof ChooseHookError ||
    err instanceof GraphicsNotApprovedError ||
    err instanceof SoundPlanInvalidError ||
    err instanceof MasterNotMetError ||
    err instanceof ArnesFalloError ||
    err instanceof SoundInputsChangedError ||
    err instanceof NoVoiceError ||
    err instanceof MusicReadError ||
    err instanceof MateInvalidError ||
    err instanceof ReopensLaterPassesError ||
    err instanceof MatteNotApprovedError ||
    err instanceof SegmenterUnavailableError ||
    err instanceof CutsNotApprovedForMatteError ||
    err instanceof NotaNoExisteError ||
    err instanceof NotasDanadasError ||
    err instanceof ReglaNoExisteError ||
    err instanceof EstiloNombreError ||
    err instanceof EstiloNoExisteError ||
    err instanceof EstiloYaExisteError ||
    err instanceof EstiloUsadoDanadoError ||
    err instanceof CambioDeEstiloError ||
    err instanceof SinVideoError ||
    err instanceof AjusteNoAplicadoError
  ) {
    return err.message;
  }
  if (err instanceof VoiceTooQuietError) {
    return `La voz está muy bajita (${num1(err.vozLufs)} LUFS): para llegar a ${num1(err.objetivoLufs)} habría que subirla ${num1(err.gananciaDb)} dB y se oiría el ruido de fondo. Graba más cerca del micrófono o sube el volumen de entrada, y vuelve a empezar desde los cortes.`;
  }
  if (err instanceof InvalidOutputError) {
    return "Claude respondió algo que no pude entender. Vuelve a intentar en un momento.";
  }
  if (err instanceof ProcessError) return `Falló un programa de apoyo: ${firstLine(err.message)}`;
  if (err instanceof Error) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      const file = basename(String((err as NodeJS.ErrnoException).path ?? "")) || "un archivo";
      if (file === "plan-cortes.json") return "No encuentro plan-cortes.json. Corre pnpm run edit <id> para generarlo.";
      return `No encuentro el archivo ${file}. Corre pnpm run edit <id> --pasada 1 para rehacer la pasada.`;
    }
    if (/^claude CLI/.test(err.message)) {
      const detail = firstLine(err.message);
      if (LOGIN_HINT.test(err.message)) {
        return `Claude no me dejó entrar (la sesión venció o falta iniciarla). Corre «claude auth login» en tu Terminal y vuelve a intentar.\nDetalle: ${detail}`;
      }
      return `No pude hablar con Claude: ${detail}`;
    }
    return firstLine(err.message) || "Algo salió mal.";
  }
  return `Algo salió mal: ${String(err).slice(0, 400)}`;
}
