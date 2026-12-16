import { describe, expect, it } from "vitest";
import { matchKeyword } from "../../src/leads/match.ts";

const KEYWORDS = ["PH", "SOFTWARE", "AGENTE"];

describe("matchKeyword", () => {
  it.each([
    ["ph", "PH"],
    ["PH", "PH"],
    ["PH!", "PH"],
    ["quiero info Ph", "PH"],
    ["...ph?", "PH"],
    ["(software)", "SOFTWARE"],
    ["Agente por favor", "AGENTE"],
    ["ph\nsoftware", "PH"],
  ])("matches %j as %s", (text, expected) => {
    expect(matchKeyword(text, KEYWORDS)).toBe(expected);
  });

  it.each(["graph", "phone", "phd", "alpha", "softwares", "agentes", "ph3", "sin nada", ""])(
    "does not match %j",
    (text) => {
      expect(matchKeyword(text, KEYWORDS)).toBeNull();
    },
  );

  it("ignores accents on both sides", () => {
    expect(matchKeyword("quiero más info, SÓFTWARE", KEYWORDS)).toBe("SOFTWARE");
    expect(matchKeyword("sofware", KEYWORDS)).toBeNull();
    expect(matchKeyword("Ágente", KEYWORDS)).toBe("AGENTE");
    expect(matchKeyword("canción", ["CANCIÓN"])).toBe("CANCIÓN");
    expect(matchKeyword("cancion", ["CANCIÓN"])).toBe("CANCIÓN");
  });

  it("returns the first keyword in the comment's own word order, not the list order", () => {
    expect(matchKeyword("AGENTE y PH", KEYWORDS)).toBe("AGENTE");
    expect(matchKeyword("software, ph, agente", KEYWORDS)).toBe("SOFTWARE");
  });

  it("handles emoji and hashtags around the word", () => {
    expect(matchKeyword("🔥PH🔥", KEYWORDS)).toBe("PH");
    expect(matchKeyword("#ph", KEYWORDS)).toBe("PH");
  });

  it("returns null with no keywords", () => {
    expect(matchKeyword("PH", [])).toBeNull();
  });
});
