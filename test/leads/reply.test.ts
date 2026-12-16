import { describe, expect, it } from "vitest";
import { buildLeadReply, isChatUsername, MISSING_LINK_TEXT } from "../../src/leads/reply.ts";

const GIFT = { title: "Tareas que un agente de IA le quita a un administrador", receive: "La guía en PDF." };
const LEAD = { username: "ana.perez", keyword: "PH" };

describe("buildLeadReply", () => {
  it("fills the default template with username, title and link", () => {
    const r = buildLeadReply({ lead: LEAD, gift: { ...GIFT, url: "https://example.com/guia" } });
    expect(r.missingLink).toBe(false);
    expect(r.text).toBe(
      "¡Hola @ana.perez! Gracias por comentar 🙌 Aquí tienes la guía «Tareas que un agente de IA le quita a un administrador»: https://example.com/guia\n" +
        "Si quieres, te muestro cómo funcionaría en tu caso. ¿Qué es lo que más te quita tiempo hoy?",
    );
  });

  it("uses a visible placeholder and flags missingLink when the gift has no url", () => {
    const r = buildLeadReply({ lead: LEAD, gift: GIFT });
    expect(r.missingLink).toBe(true);
    expect(r.text).toContain("[enlace de la guía pendiente]");
    expect(r.text).toBe(buildLeadReply({ lead: LEAD, gift: { ...GIFT, url: undefined } }).text);
    expect(MISSING_LINK_TEXT).toBe("[enlace de la guía pendiente]");
  });

  it("uses the custom message of the gift", () => {
    const r = buildLeadReply({
      lead: LEAD,
      gift: { ...GIFT, url: "https://example.com/g", message: "Hey {usuario}, {titulo} -> {enlace} ({usuario})" },
    });
    expect(r.text).toBe(`Hey ana.perez, ${GIFT.title} -> https://example.com/g (ana.perez)`);
  });

  it("does not re-expand placeholders found inside inserted values", () => {
    const r = buildLeadReply({ lead: LEAD, gift: { ...GIFT, title: "Guía {enlace}", url: "https://example.com/g" } });
    expect(r.text).toContain("«Guía {enlace}»");
  });

  it("drops the username when it is not a valid handle", () => {
    const r = buildLeadReply({ lead: { username: "<script>alert(1)</script>", keyword: "PH" }, gift: { ...GIFT, url: "https://example.com/g" } });
    expect(r.text).not.toContain("script");
    expect(r.text).not.toContain("@");
    expect(r.text.startsWith("¡Hola! Gracias por comentar")).toBe(true);
  });

  it("falls back to a link-less DM opener when the keyword has no gift", () => {
    const r = buildLeadReply({ lead: { username: "dan", keyword: "AGENTE" }, gift: undefined });
    expect(r.missingLink).toBe(false);
    expect(r.text).toContain("@dan");
    expect(r.text).not.toContain("http");
    expect(r.text).not.toContain("{");
    expect(r.text).toContain("¿");
  });

  it("validates usernames like Instagram handles", () => {
    expect(isChatUsername("ana.perez")).toBe(true);
    expect(isChatUsername("bob_x")).toBe(true);
    expect(isChatUsername("a b")).toBe(false);
    expect(isChatUsername("")).toBe(false);
    expect(isChatUsername("x".repeat(31))).toBe(false);
    expect(isChatUsername("ana/perez")).toBe(false);
  });
});
