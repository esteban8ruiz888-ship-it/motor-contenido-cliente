import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const skill = readFileSync(".claude/skills/copy-video-style/SKILL.md", "utf8");
const docs = readFileSync("docs/edicion.md", "utf8");

describe("la skill copy-video-style y la documentación hablan del puente de estilo", () => {
  it("la skill termina guardando el estilo con el comando de importar", () => {
    expect(skill).toContain("estilo:importar");
    expect(skill).toContain("guardar como estilo del motor");
    expect(skill).not.toContain("save the style as a reusable preset that the daily run uses");
    expect(skill.indexOf("guardar como estilo del motor")).toBeGreaterThan(skill.indexOf("## Step 6"));
  });
  it("la skill sigue teniendo sus pasos de siempre", () => {
    for (const s of ["## Step 1", "## Step 2", "## Step 3", "## Step 4", "## Step 5", "## Step 6", "## When something goes wrong"]) expect(skill).toContain(s);
  });
  it("edicion.md explica los campos nuevos, --estilo y el importador", () => {
    for (const s of ["estilo:importar", "--estilo", "--fuentes", "--estudio", "pop", "subir", "aparecer", "contorno", "caja", "frase", "clave", "anterior-"]) expect(docs).toContain(s);
  });
  it("la skill no manda a rehacer la pasada 3 como si fuera inofensivo", () => {
    const step7 = skill.slice(skill.indexOf("## Step 7"), skill.indexOf("## When something goes wrong"));
    expect(step7).toContain("--tramo 0:00-0:05");
    expect(step7).toMatch(/borra/);
    expect(step7).toContain("FINAL.mp4");
    expect(step7).not.toMatch(/redrawn the next time they run\s+`pnpm run edit <id> --pasada 3`/);
  });
  it("edicion.md ya no dice lo que dejó de ser cierto", () => {
    expect(docs).not.toContain("No hay caja detrás del texto ni color de acento");
    expect(docs).not.toContain("por ahora solo existe");
    expect(docs).not.toContain("Siempre es **una palabra por subtítulo**");
    // The importer now turns the cutout on when the card puts a word behind the person.
    const noSeCopia = docs.split("\n").find((l) => l.includes("**Lo que no se copia:**")) ?? "";
    expect(noSeCopia).not.toContain("texto detrás");
    expect(docs).toMatch(/\*\*Texto detrás:\*\*[^\n]*recorte\.activo/);
  });
  it("edicion.md explica la pasada 4 de gráficos", () => {
    for (const s of ["plan-graficos.json", "--gancho", "aprobacion-graficos.json", "critico", "gancho-apilado", "cifra-gigante", "barrido", "destello", "graficos", "OFL", "titulo-calma"]) {
      expect(docs).toContain(s);
    }
    expect(docs).toMatch(/titulo-calma[^\n]*llega después/);
    expect(docs).not.toMatch(/gráficos y el sonido llegan en una versión próxima/);
    expect(docs).not.toContain("**Lo que no se copia:** el gancho, las cifras gigantes");
  });
  it("la skill dice que el importador ahora copia el gancho y la cifra", () => {
    expect(skill).not.toContain("the hook, the giant figures and the person's footage are not copied");
    const step7 = skill.slice(skill.indexOf("## Step 7"), skill.indexOf("## When something goes wrong"));
    expect(step7).toContain("estilo:importar");
    expect(step7).toMatch(/gancho/);
    expect(step7).toMatch(/cifra/);
    expect(step7).toMatch(/still does not copy:\s+logos and transitions/);
    expect(step7).toMatch(/texto detrás de la cabeza/);
  });
  it("edicion.md explica la pasada 5 de sonido", () => {
    for (const s of ["plan-sonido.json", "medicion-sonido.json", "sonorizado.mp4", "--musica", "--sin-musica", "brand/recursos/musica", "−14", "−1,5", "whoosh", "golpe", "derechos"]) {
      expect(docs).toContain(s);
    }
    expect(docs).not.toContain("El sonido (pasada 5) llega después");
    expect(docs).not.toMatch(/Lo que no se copia:\*\*[^\n]*las transiciones, el sonido/);
  });
  it("la skill dice que el importador copia los números del sonido y nunca un sonido", () => {
    const step7 = skill.slice(skill.indexOf("## Step 7"), skill.indexOf("## When something goes wrong"));
    expect(step7).not.toMatch(/transitions and sound/);
    expect(step7).toMatch(/sonido/);
    expect(readFileSync(".gitignore", "utf8")).toContain("brand/recursos/musica/");
  });
});

describe("la pasada 2 de recorte está documentada", () => {
  it("edicion.md explica el recorte, su comando, sus archivos y la licencia", () => {
    for (const x of ["Pasada 2: el recorte", "recorte:preparar", "mate.mp4", "vista-recorte.mp4", "texto detrás", "Apache-2.0", "--rehacer"]) expect(docs).toContain(x);
  });
  it("la skill copy-video-style anota el campo del texto detrás", () => {
    expect(readFileSync(".claude/skills/copy-video-style/SKILL.md", "utf8")).toMatch(/texto detrás/);
  });
  it(".gitignore deja fuera recorte-tmp/", () => {
    expect(readFileSync(".gitignore", "utf8")).toMatch(/^recorte-tmp\/$/m);
  });
  it("edicion.md explica las notas, las reglas guardadas y los estilos con nombre", () => {
    for (const t of ["--nota", "--notas", "--nota-ok", "--nota-no", "--nota-quitar", "notas.json", "brand/notas-edicion.md", "estilo:guardar", "estilo:reglas", "brand/estilos", "estilo-usado.json", "--pasada", "no las guardo solas"]) {
      expect(docs).toContain(t);
    }
  });
  it("la skill ofrece guardar el estilo con un nombre en el paso 7", () => {
    const step7 = skill.slice(skill.indexOf("## Step 7"), skill.indexOf("## When something goes wrong"));
    expect(step7).toContain("estilo:guardar");
    expect(step7).toContain("estilo:importar");
  });
});
