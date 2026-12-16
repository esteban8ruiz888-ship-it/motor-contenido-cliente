export interface CutParams {
  /** A silence strictly longer than this is a pause (seconds). */
  pauseMinS: number;
  /** Total breath kept inside a removed pause (seconds). */
  breathS: number;
  fadeMs: number;
  windowMs: number;
  noiseDb: number;
  overlapMinS: number;
  overlapMinFraction: number;
  minSegmentS: number;
  snapRadiusS: number;
  /** A gap between two words longer than this (seconds) becomes digital silence (it may hold background talk Whisper did not transcribe). */
  silenciarHuecoDesdeS: number;
  /** Each silenced gap is shrunk by this much on both sides (seconds): Whisper's word ends are often a few tens of ms early. */
  silencioMargenS: number;
  /** Length of the ramps at both edges of a silenced gap (ms). */
  silencioRampaMs: number;
  /** After cutting, no stretch without voice may be longer than this (seconds). */
  vacioMaxS: number;
}

export const CUT_DEFAULTS: CutParams = {
  pauseMinS: 0.4,
  breathS: 0.1,
  fadeMs: 12,
  windowMs: 50,
  noiseDb: -35,
  overlapMinS: 0.15,
  overlapMinFraction: 0.5,
  minSegmentS: 0.05,
  snapRadiusS: 0.1,
  silenciarHuecoDesdeS: 0.15,
  silencioMargenS: 0.07,
  silencioRampaMs: 10,
  vacioMaxS: 0.45,
};

export interface TimingParams {
  /** Padding added on each side of a voiced run before it goes to Whisper (seconds). */
  chunkPadS: number;
  /** Runs with less voice than this are clicks, not speech (seconds). A short word such as «sí» lasts about 0.15 s. */
  minVoicedS: number;
  /** A run shorter than this (seconds) could be noise: Whisper's answer for it is only kept when it is one short word. */
  shortRunS: number;
  /** Most letters per second of voice a word in a short run may have (a run of 0.15 s holds at most 3 letters). */
  shortRunLettersPerS: number;
  /** Fraction of a word's estimated length by which its start precedes its DTW anchor. */
  kappa: number;
  /** Largest move of a start towards a rising energy edge (seconds). */
  snapRadiusS: number;
  /** Cost (dB per second) of moving a start away from where it was estimated. */
  snapPenalty: number;
  /** Shortest length a placed word is given (seconds). */
  minWordS: number;
  /** Weight of each letter next to the syllables when estimating how long a word lasts. */
  lettersWeight: number;
  /** How far from a run's coarse edge the real voice edge is searched (seconds). */
  edgeSearchS: number;
  edgeAboveFloorDb: number;
  edgeMinDb: number;
  fineWindowMs: number;
  /** Half span, in fine windows, of the energy rise measured at an edge. */
  riseHalfSpan: number;
}

export const TIMING_DEFAULTS: TimingParams = {
  chunkPadS: 0.15,
  minVoicedS: 0.1,
  shortRunS: 0.2,
  shortRunLettersPerS: 20,
  kappa: 0.45,
  snapRadiusS: 0.08,
  snapPenalty: 40,
  minWordS: 0.06,
  lettersWeight: 0.15,
  edgeSearchS: 0.15,
  edgeAboveFloorDb: 12,
  edgeMinDb: -60,
  fineWindowMs: 10,
  riseHalfSpan: 3,
};
