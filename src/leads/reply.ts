import type { Gift } from "../carousel/config.ts";

/** Shown instead of the link while the gift has no `url`. */
export const MISSING_LINK_TEXT = "[enlace de la guía pendiente]";

export const GIFT_TEMPLATE =
  "¡Hola @{usuario}! Gracias por comentar 🙌 Aquí tienes la guía «{titulo}»: {enlace}\nSi quieres, te muestro cómo funcionaría en tu caso. ¿Qué es lo que más te quita tiempo hoy?";

/** For keywords without a gift: opens the conversation, no link. */
export const DM_OPENER_TEMPLATE = "¡Hola @{usuario}! Gracias por comentar 🙌 Cuéntame, ¿qué necesitas resolver hoy? Con eso te digo cómo puedo ayudarte.";

const USERNAME = /^[A-Za-z0-9._]{1,30}$/;

/** True when the username is safe to insert in a reply and to use in an `ig.me` link. */
export function isChatUsername(username: string): boolean {
  return USERNAME.test(username);
}

export interface LeadReply {
  text: string;
  /** The gift exists but has no `url` yet, so the text carries a visible placeholder. */
  missingLink: boolean;
}

/** The reply the owner copies and sends by hand. Pure: nothing is sent from here. */
export function buildLeadReply(input: { lead: { username: string; keyword: string }; gift: Gift | undefined }): LeadReply {
  const { lead, gift } = input;
  const validUser = isChatUsername(lead.username);
  const username = validUser ? lead.username : "";
  const missingLink = gift !== undefined && !gift.url;
  const template = gift ? (gift.message ?? GIFT_TEMPLATE) : DM_OPENER_TEMPLATE;
  const values: Record<string, string> = {
    usuario: username,
    titulo: gift?.title ?? "",
    enlace: gift?.url || MISSING_LINK_TEXT,
  };
  // One pass, so a value that happens to contain "{enlace}" is never expanded again.
  // A leading "@" belongs to the username: without a valid one both disappear.
  let text = template.replace(/(@?)\{(usuario|titulo|enlace)\}/g, (_, at: string, key: string) => {
    const value = values[key] ?? "";
    return key === "usuario" && value === "" ? "" : at + value;
  });
  if (!validUser) text = text.replace(/ {2,}/g, " ").replace(/ +([!,.:;?])/g, "$1");
  return { text, missingLink };
}
