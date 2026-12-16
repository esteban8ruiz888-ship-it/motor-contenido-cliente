export interface TranscribeInput {
  videoUrl: string;
  /** Only the first `maxSeconds` of audio are transcribed. */
  maxSeconds: number;
}

export interface Transcriber {
  name: string;
  transcribe(input: TranscribeInput): Promise<string>;
}
