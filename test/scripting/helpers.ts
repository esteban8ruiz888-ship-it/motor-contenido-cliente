import { join } from "node:path";
import { loadBrandKit, type BrandKit, type Lesson } from "../../src/brand/load.ts";
import type { Script } from "../../src/scripting/schema.ts";

const FIX = join(import.meta.dirname, "..", "fixtures", "brand");

export const NOW = new Date("2026-11-01T12:00:00Z");

export async function completeKit(): Promise<BrandKit> {
  return loadBrandKit(join(FIX, "complete"));
}

export function lesson(rule: string): Lesson {
  return { date: "2026-03-01", scope: "script", rule, evidence: "test" };
}

export function validScript(over: Partial<Script> = {}): Script {
  return {
    title: "Tres herramientas gratis",
    hook: "Tres herramientas gratis que te ahorran horas cada semana",
    sections: {
      problema: "Si vendes servicios, pierdes las tardes respondiendo mensajes iguales. Y cada respuesta tarde es un cliente que se enfría.",
      solucion:
        "Primero anota las tareas que repites cada semana. Después elige una y descríbela con pasos claros. Pídele a la inteligencia artificial que la haga y revisa el resultado.",
      prueba: "Construí una automatización que ahorra 5 horas semanales. La uso todos los días con mis clientes.",
    },
    cta: "Comenta CURSO y te mando el recorrido completo.",
    onScreenText: ["Automatiza lo repetitivo", "Comenta CURSO"],
    pillar: "herramientas-ia",
    hookPattern: "list",
    format: "talking_head",
    angle: "tutorial",
    ctaType: "comment_keyword",
    ...over,
  };
}

/** Same script with one section replaced. */
export function withSection(key: keyof Script["sections"], text: string, base: Script = validScript()): Script {
  return { ...base, sections: { ...base.sections, [key]: text } };
}

export function spokenOf(s: Script): string {
  return [s.hook, s.sections.problema, s.sections.solucion, s.sections.prueba, s.cta].join(" ");
}

/** `words` filler words split into sentences of at most 12 words (the validator caps sentences at 14). */
export function sentencesOf(words: number, word = "paso"): string {
  const out: string[] = [];
  for (let left = words; left > 0; left -= 12) out.push(`${Array.from({ length: Math.min(12, left) }, () => word).join(" ")}.`);
  return out.join(" ");
}

const SECONDS_BY_STYLE = { quick: 22, story: 40, demo: 35, opinion: 30, narrado: 40, dialogo: 35 } as const;

/** A valid script whose spoken length fits the video style named in the prompt's brief (default length otherwise). */
export function validScriptForPrompt(prompt: string): Script {
  const style = /video style: (quick|story|demo|opinion|narrado|dialogo)/.exec(prompt)?.[1] as keyof typeof SECONDS_BY_STYLE | undefined;
  if (!style) return validScript();
  const targetWords = Math.round((SECONDS_BY_STYLE[style] / 60) * 170);
  const base = validScript({ cta: "Comenta CURSO." });
  const prueba = "Construí una automatización que ahorra 5 horas semanales.";
  const fixed = [base.hook, prueba, base.cta].join(" ").split(/\s+/).length;
  const rest = Math.max(2, targetWords - fixed);
  const problema = Math.max(1, Math.min(24, Math.round(rest * 0.35)));
  const solucion = Math.max(1, Math.min(36, rest - problema));
  const extra = rest - problema - solucion;
  const filled = validScript({
    sections: { problema: sentencesOf(problema, "dolor"), solucion: sentencesOf(solucion), prueba },
    cta: extra > 0 ? `${sentencesOf(extra, "ven")} Comenta CURSO.` : "Comenta CURSO.",
  });
  if (style === "narrado") {
    return { ...filled, shots: Array.from({ length: 5 }, (_, i) => ({ line: `Línea ${"abcde"[i]}`, image: "tu celular con WhatsApp lleno de mensajes" })) };
  }
  if (style === "dialogo") {
    // The dialogue carries the spoken length (it replaces the section text in the count).
    const words = Math.max(8, targetWords - 2);
    const per = Math.ceil(words / 8);
    const line = (n: number) => Array.from({ length: n }, () => "palabra").join(" ");
    const speakers = ["A", "B", "A", "B", "A", "B", "B", "A"] as const;
    return { ...filled, cta: "Comenta CURSO.", dialogue: speakers.map((speaker) => ({ speaker, text: line(per) })) };
  }
  return filled;
}

/** A script stored before the 5-beat change, as its body_md (old 4C headings). */
export const LEGACY_BODY_MD = [
  "# Guion viejo",
  "",
  "## Hook",
  "Tu negocio pierde clientes de noche.",
  "",
  "## Call Out",
  "Si respondes WhatsApp a mano, esto es para ti.",
  "",
  "## Credibility",
  "Construí una automatización que ahorra 5 horas semanales.",
  "",
  "## Compass",
  "Anota las preguntas que más te hacen.",
  "",
  "## Core Learning",
  "Responder rápido vende más.",
  "",
  "## CTA",
  "Comenta CURSO.",
  "",
  "## On-screen text",
  "- Responde rápido",
  "",
].join("\n");
