import { createConsoleNotifier } from "./console.ts";
import { createTelegramNotifier } from "./telegram.ts";
import type { Notifier } from "./types.ts";

export * from "./types.ts";
export { createConsoleNotifier } from "./console.ts";
export { createTelegramNotifier } from "./telegram.ts";

/** Telegram when both variables are set, console otherwise. */
export function pickNotifier(env: Record<string, string | undefined>): Notifier {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  if (token && chatId) return createTelegramNotifier({ token, chatId });
  return createConsoleNotifier();
}
