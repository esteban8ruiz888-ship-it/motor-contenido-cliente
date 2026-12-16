import type { Notifier } from "./types.ts";

/** Prints the message to stdout. The alternative when no Telegram keys are set. */
export function createConsoleNotifier(): Notifier {
  return {
    name: "console",
    async send({ title, body }) {
      console.log(`${title}\n\n${body}`);
    },
  };
}
