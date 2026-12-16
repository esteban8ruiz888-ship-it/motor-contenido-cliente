import { describe, expect, it } from "vitest";
import { EditArgsError, describeGraphicsResult, describeMateResult, describeNext, describeSoundResult, parseEditArgs } from "../../src/edit/cli-args.ts";
import type { SoundPassResult } from "../../src/edit/sound-pass.ts";
import { approve, markGenerated, markValidated, newState, skip } from "../../src/edit/state.ts";

const NOW = new Date("2026-12-09T10:00:00.000Z");
const toma = { archivo: "toma.mp4", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true };
const gen = { now: NOW, archivos: ["x.mp4"], huellaPlan: "h" };
const val = { now: NOW, archivos: ["x.mp4"], huellaPlan: "h", avisos: [] };

const errorOf = (argv: string[]): string => {
  try {
    parseEditArgs(argv);
  } catch (err) {
    expect(err).toBeInstanceOf(EditArgsError);
    return (err as Error).message;
  }
  throw new Error("no falló");
};

function upTo3Approved() {
  let s = newState({ scriptId: "s1", toma, now: NOW });
  s = approve(markValidated(markGenerated(s, 1, gen), 1, val), 1, { now: NOW, huellaPlan: "h" });
  s = skip(s, 2, { now: NOW, aviso: "no" });
  return approve(markValidated(markGenerated(s, 3, gen), 3, val), 3, { now: NOW, huellaPlan: "h" });
}

describe("parseEditArgs", () => {
  it("lee el id, --aprobar y --gancho", () => {
    const a = parseEditArgs(["s1", "--gancho", "2", "--aprobar"]);
    expect(a).toMatchObject({ scriptId: "s1", aprobar: true, gancho: 2, tz: "America/Bogota" });
    expect(a.pasada).toBeUndefined();
  });
  it("--gancho tiene que ser un número entero del 1 al 5", () => {
    for (const g of ["dos", "0", "9", "1.5"]) expect(errorOf(["s1", "--aprobar", "--gancho", g])).toBe("El gancho se elige con un número: --gancho 2.");
  });
  it("--gancho también sirve solo (para cambiar de gancho), pero no junto a --pasada", () => {
    expect(parseEditArgs(["s1", "--gancho", "2"])).toMatchObject({ scriptId: "s1", aprobar: false, gancho: 2 });
    expect(errorOf(["s1", "--pasada", "4", "--gancho", "2"])).toBe("--gancho no va con --pasada: para cambiar de gancho usa pnpm run edit s1 --gancho 2.");
  });
  it("acepta las pasadas 2, 4 y 5", () => {
    expect(parseEditArgs(["s1", "--pasada", "2"]).pasada).toBe(2);
    expect(parseEditArgs(["s1", "--pasada", "4"]).pasada).toBe(4);
    expect(parseEditArgs(["s1", "--pasada", "5"]).pasada).toBe(5);
    expect(errorOf(["s1", "--pasada", "6"])).toContain("tiene que ser un número del 1 al 5");
    expect(errorOf(["s1", "--pasada", "7"])).toBe("La pasada tiene que ser un número del 1 al 5.");
  });
  it("--tramo solo sirve para los subtítulos", () => {
    expect(errorOf(["s1", "--pasada", "4", "--tramo", "0:01-0:03"])).toContain("solo sirve para los subtítulos");
    expect(parseEditArgs(["s1", "--pasada", "3", "--tramo", "0:01-0:03"]).tramo).toEqual({ desdeS: 1, hastaS: 3 });
  });
  it("sin id explica cómo se usa", () => {
    expect(errorOf([])).toContain("Falta el id del guion");
    expect(errorOf([])).toContain("--pasada 1|2|3|4|5");
    expect(errorOf([])).toContain("[--musica <archivo> | --sin-musica]");
  });
  it("--musica y --sin-musica, pero no las dos", () => {
    expect(parseEditArgs(["s1", "--musica", "a.mp3"])).toMatchObject({ musica: "a.mp3", sinMusica: false });
    expect(parseEditArgs(["s1", "--sin-musica"])).toMatchObject({ sinMusica: true });
    expect(parseEditArgs(["s1"]).sinMusica).toBe(false);
    expect(parseEditArgs(["s1"]).musica).toBeUndefined();
    expect(errorOf(["s1", "--musica", "a.mp3", "--sin-musica"])).toBe("Elige una: --musica o --sin-musica.");
    expect(errorOf(["s1", "--musica"])).toContain("No entendí lo que escribiste");
  });
});

describe("describeNext", () => {
  it("pasada 4 pendiente: armar el plan", () => {
    expect(describeNext(upTo3Approved(), "s1")).toBe("Sigue: pnpm run edit s1 para que Claude proponga el gancho y las cifras.");
  });
  it("pasada 4 generada: elegir gancho y aprobar el plan", () => {
    const s = markGenerated(upTo3Approved(), 4, gen);
    expect(describeNext(s, "s1")).toBe(
      "Elige un gancho y aprueba el plan: pnpm run edit s1 --aprobar --gancho 1 (o edita plan-graficos.json antes). Si ya lo aprobaste: pnpm run edit s1 para dibujarlo.",
    );
  });
  it("pasada 4 validada: mirar y aprobar el video", () => {
    const s = markValidated(markGenerated(upTo3Approved(), 4, gen), 4, val);
    expect(describeNext(s, "s1")).toBe("Mira graficado.mp4 y critico/hoja.jpg. Si te gusta: pnpm run edit s1 --aprobar.");
  });
  it("pasada 4 aprobada: sigue el sonido", () => {
    const s = approve(markValidated(markGenerated(upTo3Approved(), 4, gen), 4, val), 4, { now: NOW, huellaPlan: "h" });
    expect(describeNext(s, "s1")).toBe("Sigue: pnpm run edit s1 para ponerle el sonido.");
    const v5 = markValidated(markGenerated(s, 5, gen), 5, val);
    expect(describeNext(v5, "s1")).toBe("Escucha sonorizado.mp4. Si te gusta: pnpm run edit s1 --aprobar.");
    expect(describeNext(approve(v5, 5, { now: NOW, huellaPlan: "h" }), "s1")).toBe(
      "Los cortes, los subtítulos, los gráficos y el sonido ya están aprobados. Tu video está en FINAL.mp4 (con sonido).",
    );
  });
  it("antes: los cortes", () => {
    const s = newState({ scriptId: "s1", toma, now: NOW });
    expect(describeNext(s, "s1")).toBe("Sigue: pnpm run edit s1 para armar los cortes.");
    expect(describeNext(markValidated(markGenerated(s, 1, gen), 1, val), "s1")).toBe("Mira cortado.mp4. Si te gusta: pnpm run edit s1 --aprobar.");
  });
});

describe("describeGraphicsResult", () => {
  const plan = {
    ganchos: [
      { texto: "UNA CASA DE 3", inicio: 1.1, fin: 3.2 },
      { texto: "TENGO A LA VENTA", inicio: 0.2, fin: 2.4 },
    ],
    cifras: [{ valor: "350", unidad: "MILLONES", inicio: 9.6, fin: 10.8 }],
    avisos: ["Quité una cifra."],
    claude: true,
    notasUsadas: [] as string[],
  };
  it("después del plan: ganchos numerados, cifras, avisos y el comando", () => {
    expect(describeGraphicsResult({ kind: "plan", dir: "/d", resumen: plan }, "s1")).toEqual([
      "Gancho 1: UNA CASA DE 3 · 1,1–3,2 s",
      "Gancho 2: TENGO A LA VENTA · 0,2–2,4 s",
      "Cifra: 350 MILLONES · 9,6–10,8 s",
      "Aviso: Quité una cifra.",
      "Elige un gancho y aprueba el plan: pnpm run edit s1 --aprobar --gancho 1 (o edita plan-graficos.json antes).",
    ]);
  });
  it("sin Claude lo dice", () => {
    const lines = describeGraphicsResult({ kind: "plan", dir: "/d", resumen: { ...plan, ganchos: [], claude: false } }, "s1");
    expect(lines.join("\n")).toContain("Claude no respondió");
    expect(lines.at(-1)).toBe("Revisa el plan y apruébalo: pnpm run edit s1 --aprobar (o edita plan-graficos.json antes).");
  });
  it("después del render: gráficos, subtítulos ocultos, crítico, hoja y video", () => {
    const lines = describeGraphicsResult(
      {
        kind: "validada",
        dir: "/d",
        resumen: { ...plan, avisos: ["Revisar: cuadro 2: tapa la cara."], duracionS: 11.6, ocultas: 2, critico: { veredicto: "corregir", lineas: ["Cuadro 2: tapa la cara."], hoja: "/d/critico/hoja.jpg" } },
      },
      "s1",
    );
    expect(lines).toEqual([
      "Puse 2 gráficos.",
      "Quité 2 subtítulos que repetían un gráfico.",
      "Aviso: Revisar: cuadro 2: tapa la cara.",
      "Claude revisó los cuadros y sugiere corregir:",
      "- Cuadro 2: tapa la cara.",
      "Hoja de cuadros: /d/critico/hoja.jpg",
      "Para probar otro gancho sin pedir un plan nuevo: pnpm run edit s1 --gancho N (del 1 al 2).",
      "Video: /d/graficado.mp4. Si te gusta: pnpm run edit s1 --aprobar.",
    ]);
  });
  it("sin revisar: lista las preguntas para mirar la hoja", () => {
    const lines = describeGraphicsResult(
      { kind: "validada", dir: "/d", resumen: { ...plan, ganchos: [], avisos: [], duracionS: 11.6, ocultas: 1, critico: { veredicto: "sin-revisar", lineas: ["¿Tapa la cara?"], hoja: "/d/critico/hoja.jpg" } } },
      "s1",
    );
    expect(lines).toEqual([
      "Puse 1 gráfico.",
      "Quité 1 subtítulo que repetía un gráfico.",
      "Preguntas para mirar la hoja:",
      "- ¿Tapa la cara?",
      "Hoja de cuadros: /d/critico/hoja.jpg",
      "Video: /d/graficado.mp4. Si te gusta: pnpm run edit s1 --aprobar.",
    ]);
  });
  it("plan pendiente y ya validada", () => {
    expect(describeGraphicsResult({ kind: "plan-pendiente", dir: "/d", resumen: plan }, "s1").at(-1)).toBe(
      "Elige un gancho y aprueba el plan: pnpm run edit s1 --aprobar --gancho 1 (o edita plan-graficos.json antes).",
    );
    expect(describeGraphicsResult({ kind: "ya-validada", dir: "/d" }, "s1")).toEqual([
      "Los gráficos ya están listos y el plan no cambió.",
      "Video: /d/graficado.mp4. Si te gusta: pnpm run edit s1 --aprobar.",
    ]);
  });
});

describe("describeSoundResult", () => {
  const base: SoundPassResult = {
    kind: "validada",
    dir: "/out/s1",
    resumen: {
      eventos: [
        { t: 2.487, tipo: "salida-gancho" },
        { t: 9.423, tipo: "entrada-cifra" },
      ],
      musica: { fuente: "sintetizada", archivo: null, bpm: 122 },
      vozLufs: -13.76,
      final: { i: -13.8, tp: -3.9, lra: 1.7 },
      cumple: true,
      motivos: [],
      avisos: ["Un aviso."],
    },
  };
  it("validada: efectos, música, voz, máster, avisos y cómo aprobar", () => {
    const text = describeSoundResult(base, "s1").join("\n");
    expect(text).toContain("0:02,5");
    expect(text).toContain("whoosh");
    expect(text).toContain("golpe");
    expect(text).toContain("Música: la base propia a 122 BPM");
    expect(text).toContain("Voz: −13,8 LUFS");
    expect(text).toContain("Máster: −13,8 LUFS y pico −3,9 dB (pedido: −14 y menos de −1,5)");
    expect(text).toContain("Aviso: Un aviso.");
    expect(text).toContain("/out/s1/sonorizado.mp4");
    expect(text).toContain("Si te gusta: pnpm run edit s1 --aprobar");
  });
  it("las otras músicas", () => {
    const con = (musica: { fuente: "propia" | "ninguna"; archivo: string | null; bpm: null; elegidaCon?: "--musica" | "--sin-musica" }) =>
      describeSoundResult({ ...base, resumen: { ...(base as Extract<SoundPassResult, { kind: "validada" }>).resumen, musica } }, "s1").join("\n");
    expect(con({ fuente: "propia", archivo: "/m/tema.mp3", bpm: null })).toContain("Música: la de tu carpeta (tema.mp3)");
    expect(con({ fuente: "ninguna", archivo: null, bpm: null })).toContain("Sin música");
    expect(con({ fuente: "propia", archivo: "/x/mía.mp3", bpm: null, elegidaCon: "--musica" })).toContain("Música: la tuya (mía.mp3), la que elegiste con --musica. Se queda así hasta que la cambies; para volver a la de tu estilo: --musica estilo");
    expect(con({ fuente: "ninguna", archivo: null, bpm: null, elegidaCon: "--sin-musica" })).toContain("Sin música, como elegiste con --sin-musica. Se queda así hasta que la cambies; para volver a la de tu estilo: --musica estilo");
  });
  it("si el máster no cumple lo dice, con los motivos y cómo rehacerlo", () => {
    const r = base as Extract<SoundPassResult, { kind: "validada" }>;
    const text = describeSoundResult({ ...r, resumen: { ...r.resumen, cumple: false, motivos: ["El pico quedó alto."] } }, "s1").join("\n");
    expect(text).toContain("no cumple");
    expect(text).toContain("El pico quedó alto.");
    expect(text).toContain("pnpm run edit s1 --pasada 5");
    expect(text).not.toContain("Si te gusta");
  });
  it("ya validada y ya aprobada", () => {
    expect(describeSoundResult({ kind: "ya-validada", dir: "/out/s1" }, "s1").join(" ")).toContain("sonorizado.mp4");
    expect(describeSoundResult({ kind: "ya-aprobada", dir: "/out/s1" }, "s1").join(" ")).toContain("--pasada 5");
  });
});

describe("pasada 2: el recorte en la línea de comandos", () => {
  it("--rehacer solo va con --pasada 2", () => {
    expect(parseEditArgs(["s1", "--pasada", "2", "--rehacer"])).toMatchObject({ pasada: 2, rehacer: true });
    expect(parseEditArgs(["s1"]).rehacer).toBe(false);
    expect(errorOf(["s1", "--rehacer"])).toBe("--rehacer solo va con el recorte: pnpm run edit s1 --pasada 2 --rehacer.");
    expect(errorOf(["s1", "--pasada", "3", "--rehacer"])).toBe("--rehacer solo va con el recorte: pnpm run edit s1 --pasada 2 --rehacer.");
  });
  it("describeNext: el recorte validado se mira en vista-recorte.mp4", () => {
    let s = newState({ scriptId: "s1", toma, now: NOW });
    s = approve(markValidated(markGenerated(s, 1, gen), 1, val), 1, { now: NOW, huellaPlan: "h" });
    s = markValidated(markGenerated(s, 2, gen), 2, val);
    expect(describeNext(s, "s1")).toBe("Mira vista-recorte.mp4 (la persona sobre fondo magenta). Si los bordes y el pelo se ven bien: pnpm run edit s1 --pasada 2 --aprobar.");
  });
  it("describeMateResult: omitida sin programa lo dice simple, con el comando", () => {
    const l = describeMateResult({ estado: "omitida", motivo: "sin-modelo", mensaje: "Aún no está listo. Apruébalo corriendo: pnpm run recorte:preparar.", comando: "pnpm run recorte:preparar" }, "s1");
    expect(l[0]).toBe("Este video sigue sin texto detrás de la cabeza. Aún no está listo. Apruébalo corriendo: pnpm run recorte:preparar.");
    expect(l.at(-1)).toBe("Sigue: pnpm run edit s1 para poner los subtítulos.");
    // Not available here (no command to run): the message alone, without saying the same thing twice.
    const win = "En Windows todavía no está disponible el recorte de la persona, así que el video sigue sin texto detrás de la cabeza.";
    expect(describeMateResult({ estado: "omitida", motivo: "sin-modelo", mensaje: win }, "s1")).toEqual([win, "Sigue: pnpm run edit s1 para poner los subtítulos."]);
    const off = describeMateResult({ estado: "omitida", motivo: "estilo-sin-recorte", mensaje: "Este estilo no usa texto detrás de la cabeza." }, "s1");
    expect(off[0]).toBe("Este estilo no usa texto detrás de la cabeza.");
  });
  it("describeMateResult: validada dice el programa, los cuadros, los avisos y la carpeta", () => {
    const res = { estado: "validada" as const, motor: "vision" as const, cuadros: 180, avisos: ["No encontré a ninguna persona en el video."], archivos: ["/o/s1/mate.mp4", "/o/s1/vista-recorte.mp4"], segundos: 4.25 };
    const t = describeMateResult(res, "s1").join("\n");
    for (const x of ["Vision de Apple", "180 cuadros", "4,3 s", "Aviso: No encontré a ninguna persona", "/o/s1", "vista-recorte.mp4", "--pasada 2 --aprobar"]) expect(t).toContain(x);
    expect(t).not.toContain("tosco");
    expect(describeMateResult({ ...res, motor: "mediapipe" }, "s1").join("\n")).toContain("el recorte es más tosco en el pelo");
  });
  it("describeMateResult: ya aprobada y ya lista", () => {
    expect(describeMateResult({ estado: "ya-aprobada" }, "s1")).toEqual(["El recorte ya está aprobado. Para rehacerlo: pnpm run edit s1 --pasada 2 --rehacer."]);
    expect(describeMateResult({ estado: "ya-validada" }, "s1")[0]).toContain("ya está listo");
  });
});

describe("parseEditArgs con notas", () => {
  it("lee --nota con --pasada y --estilo, y los otros cuatro", () => {
    expect(parseEditArgs(["s1", "--nota", "  el gancho corto ", "--pasada", "4", "--estilo", "calma"])).toMatchObject({ nota: "el gancho corto", pasada: 4, estilo: "calma", notas: false });
    expect(parseEditArgs(["s1", "--notas"]).notas).toBe(true);
    expect(parseEditArgs(["s1", "--nota-ok", "2"]).notaOk).toBe(2);
    expect(parseEditArgs(["s1", "--nota-no", "3"]).notaNo).toBe(3);
    expect(parseEditArgs(["s1", "--nota-quitar", "1"]).notaQuitar).toBe(1);
    expect(parseEditArgs(["s1"]).notas).toBe(false);
  });
  it("cada combinación imposible tiene su propio mensaje simple", () => {
    const msgs = [
      errorOf(["s1", "--nota", "x", "--aprobar"]),
      errorOf(["s1", "--nota", "x", "--gancho", "1"]),
      errorOf(["s1", "--nota", "x", "--tramo", "0:00-0:02"]),
      errorOf(["s1", "--nota", "x", "--musica", "a.mp3"]),
      errorOf(["s1", "--nota-ok", "1", "--sin-musica"]),
      errorOf(["s1", "--nota", "x", "--notas"]),
      errorOf(["s1", "--nota", ""]),
      errorOf(["s1", "--nota", "a".repeat(501)]),
      errorOf(["s1", "--nota-ok", "abc"]),
      errorOf(["s1", "--pasada", "2", "--nota", "x"]),
      errorOf(["s1", "--notas", "--pasada", "4"]),
    ];
    expect(msgs[0]).toMatch(/--aprobar/);
    expect(msgs[1]).toMatch(/--gancho/);
    expect(msgs[2]).toMatch(/--tramo/);
    expect(msgs[3]).toMatch(/--musica/);
    expect(msgs[4]).toMatch(/--sin-musica/);
    expect(msgs[5]).toMatch(/una sola/);
    expect(msgs[6]).toMatch(/vacía/);
    expect(msgs[7]).toMatch(/500/);
    expect(msgs[8]).toMatch(/número de la nota/);
    expect(msgs[9]).toMatch(/1, 3, 4 o 5/);
    expect(msgs[10]).toMatch(/--pasada solo va con --nota/);
  });
});
