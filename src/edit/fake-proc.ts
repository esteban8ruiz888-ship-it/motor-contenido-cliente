import type { ProcessResult, RunProcess } from "./proc.ts";

export interface FakeCall {
  cmd: string;
  args: string[];
}

/** Test double for RunProcess: records every call; the handler may write files or throw a ProcessError. */
export function createFakeRunProcess(
  handler: (call: FakeCall) => ProcessResult | void | Promise<ProcessResult | void>,
): { run: RunProcess; calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  const run: RunProcess = async (cmd, args) => {
    const call = { cmd, args: [...args] };
    calls.push(call);
    return (await handler(call)) ?? { stdout: "", stderr: "" };
  };
  return { run, calls };
}
