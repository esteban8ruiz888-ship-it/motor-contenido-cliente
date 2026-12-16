import { sectionsFromLegacy, SECTION_HEADINGS, SHOT_SEP, spokenParts, type DialogueLine, type Script, type Shot } from "../scripting/schema.ts";
import { estimateDurationS } from "../scripting/text.ts";

export type ParsedScript = Pick<Script, "title" | "hook" | "sections" | "cta" | "onScreenText"> & {
  topTitle?: string;
  shots?: Shot[];
  dialogue?: DialogueLine[];
};

const EXTRA_HEADINGS = ["Top title", "Shots", "Dialogue"];

/** The markdown without the Top title / Shots / Dialogue sections (the panel renders those as structured blocks). */
export function stripExtraSections(md: string): string {
  const out: string[] = [];
  let skipping = false;
  for (const line of md.split("\n")) {
    if (line.startsWith("## ")) skipping = EXTRA_HEADINGS.includes(line.slice(3).trim());
    if (!skipping) out.push(line);
  }
  return out.join("\n");
}

/** What is said out loud: dialogue + cta for a dialogo, hook + sections + cta otherwise. */
export function parsedSpoken(p: ParsedScript): string {
  return spokenParts(p).join(" ");
}

export const parsedSeconds = (p: ParsedScript): number => estimateDurationS(parsedSpoken(p));

const HEADINGS: Record<string, string> = {
  Hook: "hook",
  "Atención": "hook",
  ...Object.fromEntries(SECTION_HEADINGS.map(([key, heading]) => [heading, key])),
  // Scripts stored before the 5-beat structure (old 4C headings), adapted by sectionsFromLegacy.
  "Call Out": "callOut",
  Credibility: "credibility",
  Compass: "compass",
  "Core Learning": "coreLearning",
  CTA: "cta",
  "Acción": "cta",
  "On-screen text": "onScreen",
  "Top title": "topTitle",
  Shots: "shots",
  Dialogue: "dialogue",
};

/** Old 4C body: every legacy part must be there (as before), else the sections stay empty and the parse fails. */
function legacy(text: (key: string) => string): ParsedScript["sections"] {
  const old = { callOut: text("callOut"), credibility: text("credibility"), compass: text("compass"), coreLearning: text("coreLearning") };
  return Object.values(old).every((t) => t !== "") ? sectionsFromLegacy(old) : { problema: "", solucion: "", prueba: "" };
}

/** Inverse of `renderScriptMd`; also reads scripts stored with the old 4C headings. Returns null when the markdown is not a rendered script. */
export function parseScriptMd(md: string): ParsedScript | null {
  const blocks = new Map<string, string[]>();
  let title: string | null = null;
  let current: string[] | null = null;
  for (const line of md.split("\n")) {
    if (line.startsWith("## ")) {
      const key = HEADINGS[line.slice(3).trim()];
      current = key ? [] : null;
      if (key) blocks.set(key, current!);
    } else if (line.startsWith("# ") && title === null) {
      title = line.slice(2).trim();
    } else if (current) {
      current.push(line);
    }
  }
  const text = (key: string): string => (blocks.get(key) ?? []).join(" ").replace(/\s+/g, " ").trim();
  const onScreenText = (blocks.get("onScreen") ?? [])
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2).trim())
    .filter((l) => l !== "");
  const shots: Shot[] = (blocks.get("shots") ?? [])
    .filter((l) => l.startsWith("- ") && l.includes(SHOT_SEP))
    .map((l) => {
      const body = l.slice(2);
      const at = body.indexOf(SHOT_SEP);
      return { line: body.slice(0, at).trim(), image: body.slice(at + SHOT_SEP.length).trim() };
    })
    .filter((x) => x.line !== "" && x.image !== "");
  const dialogue: DialogueLine[] = (blocks.get("dialogue") ?? []).flatMap((l) => {
    const m = /^- ([AB]): (.+)$/.exec(l);
    return m ? [{ speaker: m[1] as "A" | "B", text: m[2]!.trim() }] : [];
  });
  const topTitle = text("topTitle");
  const parsed: ParsedScript = {
    title: title ?? "",
    hook: text("hook"),
    sections: SECTION_HEADINGS.some(([key]) => blocks.has(key))
      ? { problema: text("problema"), solucion: text("solucion"), prueba: text("prueba") }
      : legacy(text),
    cta: text("cta"),
    onScreenText,
    ...(topTitle !== "" && { topTitle }),
    ...(shots.length > 0 && { shots }),
    ...(dialogue.length > 0 && { dialogue }),
  };
  const required = [parsed.title, parsed.hook, parsed.cta, ...Object.values(parsed.sections)];
  return required.every((t) => t !== "") ? parsed : null;
}
