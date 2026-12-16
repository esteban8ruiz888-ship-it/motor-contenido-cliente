import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { CtaType } from "../classify/taxonomy.ts";

export const FUNNEL_STAGES = ["awareness", "consideration", "conversion"] as const;
export const OFFER_TYPES = ["curso", "saas", "servicio", "lead_magnet"] as const;
export const BRAND_FILES = ["voice.md", "pillars.md", "offers.md", "proof.md", "lessons.md"] as const;
/** Optional brand file: kits written before it existed keep working without it. */
export const AUDIENCE_FILE = "audiencia.md";
/** Optional free-Markdown personal story of the owner (## sections). Missing file: nothing changes. */
export const STORY_FILE = "historia.md";

/** Optional free Markdown: the real tools the owner uses and recommends (for tips, infographics and tool carousels). */
export const TOOLS_FILE = "herramientas.md";

export const PLACEHOLDER_MARK = "<<COMPLETAR";

const nonEmpty = z.string().min(1, "falta el valor");

export const PillarSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "el id debe ir en minúsculas y con guiones"),
  name: nonEmpty,
  stage: z.enum(FUNNEL_STAGES),
  audience: nonEmpty,
  promise: nonEmpty,
  angles: z.array(nonEmpty).min(1, "falta al menos un ángulo"),
});
export type Pillar = z.infer<typeof PillarSchema>;

export const OfferSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "el id debe ir en minúsculas y con guiones"),
  name: nonEmpty,
  type: z.enum(OFFER_TYPES),
  cta: CtaType,
  keyword: nonEmpty,
  link: nonEmpty,
});
export type Offer = z.infer<typeof OfferSchema>;

export const LessonSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  scope: nonEmpty,
  rule: nonEmpty,
  evidence: nonEmpty,
});
export type Lesson = z.infer<typeof LessonSchema>;

const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ID_MSG = "el id debe ir en minúsculas y con guiones";

export const AudienceSchema = z.object({
  id: z.string().regex(ID_RE, ID_MSG),
  name: nonEmpty,
  who: nonEmpty,
  scenes: z.array(nonEmpty).min(1, "falta al menos una escena"),
  desires: z.array(nonEmpty).min(1, "falta al menos un deseo"),
  objections: z.array(nonEmpty).min(1, "falta al menos una objeción"),
  voice: nonEmpty,
});
export type Audience = z.infer<typeof AudienceSchema>;

export const SalesAngleSchema = z.object({
  id: z.string().regex(ID_RE, ID_MSG),
  description: nonEmpty,
});
export type SalesAngle = z.infer<typeof SalesAngleSchema>;

export interface BrandKit {
  voice: string;
  pillars: Pillar[];
  offers: Offer[];
  proof: string[];
  lessons: Lesson[];
  /** Typical audiences (pains, desires, objections). Empty when the kit has no audiencia.md. */
  audiences: Audience[];
  /** Ways to sell to them (dolor, deseo, ...). Empty when the kit has no audiencia.md. */
  salesAngles: SalesAngle[];
  /** Personal story from historia.md; absent when the file does not exist. */
  historia?: string;
  /** Marks left in historia.md: while > 0 the story is not usable yet, so it is skipped (it never blocks the kit). */
  historiaPending?: number;
  /** Free text of herramientas.md; absent when the file does not exist. */
  herramientas?: string;
  placeholdersLeft: { file: string; count: number }[];
}

/** Spanish field labels used in the markdown, keyed by the schema field. */
const PILLAR_LABELS = { stage: "Etapa del embudo", audience: "Para quién", promise: "Promesa" } as const;
const OFFER_LABELS = { type: "Tipo", cta: "CTA", keyword: "Palabra clave", link: "Enlace" } as const;
const ANGLES_LABEL = "Ángulos de ejemplo";

interface Section {
  id: string;
  name: string;
  lines: string[];
}

function splitSections(text: string, file: string): Section[] {
  const sections: Section[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("## ")) {
      const m = /^##\s+(\S+)\s+—\s+(.+?)\s*$/.exec(line);
      if (!m) throw new Error(`${file}: encabezado inválido "${line}". Usá el formato "## id — Nombre".`);
      sections.push({ id: m[1]!, name: m[2]!, lines: [] });
    } else {
      sections.at(-1)?.lines.push(line);
    }
  }
  return sections;
}

function field(lines: readonly string[], label: string): string {
  for (const line of lines) {
    if (line.startsWith(`${label}:`)) return line.slice(label.length + 1).trim();
  }
  return "";
}

function bullets(lines: readonly string[], afterLabel?: string): string[] {
  let i = 0;
  if (afterLabel) {
    i = lines.findIndex((l) => l.startsWith(`${afterLabel}:`)) + 1;
    if (i === 0) return [];
  }
  const out: string[] = [];
  for (const line of lines.slice(i)) {
    if (line.startsWith("- ")) out.push(line.slice(2).trim());
    else if (afterLabel && out.length > 0 && line.trim() === "") break;
  }
  return out;
}

/** Bullets right under `label:` only; stops at the first line that is not a bullet. */
function labelBullets(lines: readonly string[], label: string): string[] {
  const i = lines.findIndex((l) => l.startsWith(`${label}:`));
  if (i === -1) return [];
  const out: string[] = [];
  for (const line of lines.slice(i + 1)) {
    if (!line.startsWith("- ")) break;
    out.push(line.slice(2).trim());
  }
  return out;
}

function validate<T>(schema: z.ZodType<T>, value: unknown, file: string, id: string, labels: Record<string, string>): T {
  const res = schema.safeParse(value);
  if (res.success) return res.data;
  const problems = res.error.issues.map((issue) => {
    const key = String(issue.path[0] ?? "");
    return `${labels[key] ?? (key || "valor")}: ${issue.message}`;
  });
  throw new Error(`${file}: sección "${id}" inválida (${problems.join("; ")})`);
}

export function parsePillars(text: string, file = "pillars.md"): Pillar[] {
  return splitSections(text, file).map((s) =>
    validate(
      PillarSchema,
      {
        id: s.id,
        name: s.name,
        stage: field(s.lines, PILLAR_LABELS.stage),
        audience: field(s.lines, PILLAR_LABELS.audience),
        promise: field(s.lines, PILLAR_LABELS.promise),
        angles: bullets(s.lines, ANGLES_LABEL),
      },
      file,
      s.id,
      { ...PILLAR_LABELS, angles: ANGLES_LABEL },
    ),
  );
}

export function parseOffers(text: string, file = "offers.md"): Offer[] {
  return splitSections(text, file).map((s) =>
    validate(
      OfferSchema,
      {
        id: s.id,
        name: s.name,
        type: field(s.lines, OFFER_LABELS.type),
        cta: field(s.lines, OFFER_LABELS.cta),
        keyword: field(s.lines, OFFER_LABELS.keyword),
        link: field(s.lines, OFFER_LABELS.link),
      },
      file,
      s.id,
      OFFER_LABELS,
    ),
  );
}

const AUDIENCE_LABELS = {
  who: "Quiénes son",
  scenes: "Escenas de dolor",
  desires: "Deseos",
  objections: "Miedos y objeciones",
  voice: "Cómo hablan",
} as const;
const ANGLES_HEADING = "Ángulos de venta";

/** Parses audiencia.md: one `## id — Nombre` section per audience plus a final `## Ángulos de venta` list. */
export function parseAudiencia(text: string, file = AUDIENCE_FILE): { audiences: Audience[]; salesAngles: SalesAngle[] } {
  const all = text.split(/\r?\n/);
  const at = all.findIndex((l) => new RegExp(`^##\\s+${ANGLES_HEADING}\\s*$`).test(l));
  const audienceText = (at === -1 ? all : all.slice(0, at)).join("\n");
  const angleLines = at === -1 ? [] : all.slice(at + 1);

  const audiences = splitSections(audienceText, file).map((s) =>
    validate(
      AudienceSchema,
      {
        id: s.id,
        name: s.name,
        who: field(s.lines, AUDIENCE_LABELS.who),
        scenes: labelBullets(s.lines, AUDIENCE_LABELS.scenes),
        desires: labelBullets(s.lines, AUDIENCE_LABELS.desires),
        objections: labelBullets(s.lines, AUDIENCE_LABELS.objections),
        voice: field(s.lines, AUDIENCE_LABELS.voice),
      },
      file,
      s.id,
      AUDIENCE_LABELS,
    ),
  );
  const seen = new Set<string>();
  for (const a of audiences) {
    if (seen.has(a.id)) throw new Error(`${file}: id duplicado "${a.id}".`);
    seen.add(a.id);
  }

  const salesAngles: SalesAngle[] = [];
  for (const line of angleLines.filter((l) => l.startsWith("- "))) {
    const m = /^- ([^:\s]+):\s*(.+)$/.exec(line);
    if (!m) throw new Error(`${file}: ${ANGLES_HEADING}: formato inválido "${line}". Usá "- id: descripción".`);
    const angle = validate(SalesAngleSchema, { id: m[1], description: m[2]!.trim() }, file, `${ANGLES_HEADING}/${m[1]}`, {});
    if (salesAngles.some((a) => a.id === angle.id)) throw new Error(`${file}: ángulo duplicado "${angle.id}".`);
    salesAngles.push(angle);
  }
  if (audiences.length > 0 && salesAngles.length === 0) {
    throw new Error(`${file}: falta la sección "## ${ANGLES_HEADING}" con al menos un ángulo ("- id: descripción").`);
  }
  return { audiences, salesAngles };
}

const LESSON_LINE = /^- (\d{4}-\d{2}-\d{2}) · \[([^\]]+)\] (.+) · (.+)$/;

/** Parses the rules under the "## Reglas" heading. Any other bullet there is an error. */
export function parseLessons(text: string, file = "lessons.md"): Lesson[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Reglas\s*$/.test(l));
  if (start === -1) return [];
  const lessons: Lesson[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith("- ")) continue;
    const m = LESSON_LINE.exec(line);
    if (!m) throw new Error(`${file}: regla con formato inválido "${line}". Formato: - YYYY-MM-DD · [scope] regla · evidencia`);
    lessons.push(LessonSchema.parse({ date: m[1], scope: m[2], rule: m[3]!.trim(), evidence: m[4]!.trim() }));
  }
  return lessons;
}

async function readBrandFile(dir: string, file: string): Promise<string> {
  try {
    return await readFile(join(dir, file), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`Falta el archivo ${file} en el kit de marca (${join(dir, file)}).`);
    }
    throw err;
  }
}

export function countPlaceholders(text: string): number {
  return text.split(PLACEHOLDER_MARK).length - 1;
}

/** Loads and validates the brand kit from a directory. Throws a clear error on a missing or malformed file. */
export async function loadBrandKit(dir: string): Promise<BrandKit> {
  const texts: Record<string, string> = {};
  for (const file of BRAND_FILES) texts[file] = await readBrandFile(dir, file);
  const get = (f: (typeof BRAND_FILES)[number]): string => texts[f]!;
  const audienceText = await readFile(join(dir, AUDIENCE_FILE), "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  const { audiences, salesAngles } = audienceText === null ? { audiences: [], salesAngles: [] } : parseAudiencia(audienceText);
  const audienceMarks = audienceText === null ? 0 : countPlaceholders(audienceText);
  const historia = await readFile(join(dir, STORY_FILE), "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  const historiaMarks = historia === null ? 0 : countPlaceholders(historia);
  const herramientas = await readFile(join(dir, TOOLS_FILE), "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  const toolMarks = herramientas === null ? 0 : countPlaceholders(herramientas);
  return {
    voice: get("voice.md"),
    pillars: parsePillars(get("pillars.md")),
    offers: parseOffers(get("offers.md")),
    proof: bullets(get("proof.md").split(/\r?\n/)),
    lessons: parseLessons(get("lessons.md")),
    audiences,
    salesAngles,
    // An unfinished story is optional material: skip it and say so, instead of blocking every script of the day.
    ...(historia !== null && historiaMarks === 0 && { historia }),
    ...(historiaMarks > 0 && { historiaPending: historiaMarks }),
    ...(herramientas !== null && herramientas.trim() !== "" && { herramientas }),
    placeholdersLeft: [
      ...BRAND_FILES.map((file) => ({ file, count: countPlaceholders(texts[file]!) })),
      ...(audienceMarks > 0 ? [{ file: AUDIENCE_FILE, count: audienceMarks }] : []),
      ...(toolMarks > 0 ? [{ file: TOOLS_FILE, count: toolMarks }] : []),
    ],
  };
}

export function isKitReady(kit: Pick<BrandKit, "placeholdersLeft">): boolean {
  return kit.placeholdersLeft.every((p) => p.count === 0);
}
