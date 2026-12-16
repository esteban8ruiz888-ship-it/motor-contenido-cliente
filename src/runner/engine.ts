export interface LlmImage {
  mediaType: "image/jpeg" | "image/png";
  base64: string;
}

export interface LlmRequest {
  model: string;
  system?: string;
  prompt: string;
  maxTurns: number;
  timeoutMs: number;
  /** Optional images sent before the prompt text (the CLI engine switches to stream-json for these). */
  images?: LlmImage[];
}

export interface LlmResponse {
  text: string;
  turns: number | null;
}

export interface LlmEngine {
  name: string;
  run(req: LlmRequest): Promise<LlmResponse>;
}
