import type { LlmEngine, LlmRequest, LlmResponse } from "./engine.ts";

export interface FakeEngine extends LlmEngine {
  /** Every request received, in order. */
  requests: LlmRequest[];
}

export function createFakeEngine(
  handler: (req: LlmRequest) => LlmResponse | Promise<LlmResponse>,
): FakeEngine {
  const requests: LlmRequest[] = [];
  return {
    name: "fake",
    requests,
    async run(req) {
      requests.push(req);
      return handler(req);
    },
  };
}
