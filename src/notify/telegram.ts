import type { Notifier } from "./types.ts";
import { retryingFetch, type FetchRetryOptions } from "../util/fetch-retry.ts";

/** Telegram accepts up to 4096 characters per message; stay a little under. */
export const TELEGRAM_MAX_CHARS = 4000;

export interface TelegramOptions {
  token: string;
  chatId: string;
  fetchImpl?: typeof fetch;
  /** Timeout and retry (network errors, 5xx, 429); injectable so tests never wait. */
  retry?: FetchRetryOptions;
}

/** Splits at line breaks when possible; a single line longer than `max` is cut hard. */
export function splitMessage(text: string, max: number = TELEGRAM_MAX_CHARS): string[] {
  const chunks: string[] = [];
  let current: string | null = null;
  for (const line of text.split("\n")) {
    let rest = line;
    while (rest.length > max) {
      if (current !== null) chunks.push(current);
      current = null;
      chunks.push(rest.slice(0, max));
      rest = rest.slice(max);
    }
    if (current === null) current = rest;
    else if (current.length + 1 + rest.length <= max) current += `\n${rest}`;
    else {
      chunks.push(current);
      current = rest;
    }
  }
  if (current !== null) chunks.push(current);
  return chunks;
}

/** The token is part of the Bot API URL path, so it must never reach an error message or a log. */
function redactor(token: string): (text: string) => string {
  const variants = [...new Set([token, encodeURIComponent(token)])];
  return (text) => variants.reduce((t, v) => t.split(v).join("<token>"), text);
}

export function createTelegramNotifier(opts: TelegramOptions): Notifier {
  const { token, chatId } = opts;
  const doFetch = retryingFetch(opts.fetchImpl ?? fetch, opts.retry);
  const redact = redactor(token);
  const url = `https://api.telegram.org/bot${token}/sendMessage`;

  async function sendOne(text: string): Promise<void> {
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text }),
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(redact(`No se pudo contactar a Telegram: ${reason}`));
    }
    let description = "";
    let ok = res.ok;
    try {
      const json = (await res.json()) as { ok?: boolean; description?: string };
      description = json.description ?? "";
      if (json.ok === false) ok = false;
    } catch {
      // Non-JSON body: rely on the HTTP status alone.
    }
    if (!ok) {
      throw new Error(redact(`Telegram rechazó el mensaje (HTTP ${res.status}): ${description || "sin detalle"}`));
    }
  }

  return {
    name: "telegram",
    async send({ title, body }) {
      for (const chunk of splitMessage(`${title}\n\n${body}`)) await sendOne(chunk);
    },
  };
}
