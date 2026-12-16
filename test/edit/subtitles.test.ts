import { describe, expect, it } from "vitest";
import type { Word } from "../../src/edit/schemas.ts";
import { DEFAULT_ESTILO } from "../../src/edit/style.ts";
import type { EstiloVideo } from "../../src/edit/style.ts";
import { buildSubtitleEvents, esPalabraFuncional } from "../../src/edit/subtitles.ts";

const mk = (rows: [string, number, number][]): Word[] => rows.map(([texto, inicio, fin], i) => ({ i, texto, inicio, fin }));
const span = (e: { inicio: number; fin: number }) => [e.inicio, e.fin];

describe("buildSubtitleEvents", () => {
  it("normal: una palabra por subtítulo, un poco antes de oírse", () => {
    const r = buildSubtitleEvents(mk([["uno", 1.0, 1.4], ["dos", 1.5, 1.9], ["tres", 2.0, 2.4]]), 10, DEFAULT_ESTILO);
    expect(r.eventos.map((e) => e.texto)).toEqual(["uno", "dos", "tres"]);
    const t = r.eventos.map(span);
    [[0.97, 1.47], [1.47, 1.97], [1.97, 2.55]].forEach(([a, b], k) => {
      expect(t[k]![0]).toBeCloseTo(a!, 3);
      expect(t[k]![1]).toBeCloseTo(b!, 3);
    });
    expect(r.eventos.map((e) => e.id)).toEqual([0, 1, 2]);
    expect(r.fusionadas).toBe(0);
  });

  it("una palabra rápida pero larga nunca se junta con otra: se muestra su tiempo real", () => {
    const r = buildSubtitleEvents(mk([["casa", 1.0, 1.1], ["luego", 1.1, 1.2], ["mesa", 1.2, 1.5]]), 10, DEFAULT_ESTILO);
    expect(r.eventos.map((e) => e.texto)).toEqual(["casa", "luego", "mesa"]);
    expect(r.fusionadas).toBe(0);
    expect(span(r.eventos[0]!)[0]).toBeCloseTo(0.97, 3);
    expect(span(r.eventos[0]!)[1]).toBeCloseTo(1.07, 3);
  });

  it("una palabra corta y rápida se junta con la SIGUIENTE", () => {
    const r = buildSubtitleEvents(mk([["de", 1.0, 1.1], ["casa", 1.1, 1.5], ["nueva", 2.5, 2.9]]), 10, DEFAULT_ESTILO);
    expect(r.eventos.map((e) => e.texto)).toEqual(["de casa", "nueva"]);
    expect(r.eventos[0]!.palabras).toEqual([0, 1]);
    expect(span(r.eventos[0]!)[0]).toBeCloseTo(0.97, 3);
    expect(span(r.eventos[0]!)[1]).toBeCloseTo(1.57, 3);
    expect(r.fusionadas).toBe(2);
  });

  it("una palabra corta con tiempo para leerse se queda sola", () => {
    const r = buildSubtitleEvents(mk([["de", 1.0, 1.2], ["la", 1.2, 1.5], ["casa", 1.5, 1.9]]), 10, DEFAULT_ESTILO);
    expect(r.eventos.map((e) => e.texto)).toEqual(["de", "la", "casa"]);
    expect(r.fusionadas).toBe(0);
  });

  it("una palabra corta y rápida al final de una frase (antes de una pausa) se junta con la ANTERIOR", () => {
    const r = buildSubtitleEvents(mk([["casa", 1.0, 1.4], ["y", 1.4, 1.45], ["luego", 3.0, 3.4]]), 10, DEFAULT_ESTILO);
    expect(r.eventos.map((e) => e.texto)).toEqual(["casa y", "luego"]);
    expect(r.eventos[0]!.palabras).toEqual([0, 1]);
    expect(span(r.eventos[0]!)[0]).toBeCloseTo(0.97, 3);
    expect(span(r.eventos[0]!)[1]).toBeCloseTo(1.57, 3);
  });

  it("una palabra corta aislada (pausa antes y después) se muestra sola, sin pasar de su voz más el sostén", () => {
    const r = buildSubtitleEvents(mk([["sí", 1.0, 1.1], ["casa", 3.0, 3.4]]), 10, DEFAULT_ESTILO);
    expect(r.eventos.map((e) => e.texto)).toEqual(["sí", "casa"]);
    expect(span(r.eventos[0]!)[0]).toBeCloseTo(0.97, 3);
    expect(span(r.eventos[0]!)[1]).toBeCloseTo(1.25, 3);
  });

  it("un subtítulo no pasa del fin de su frase más el sostén aunque la siguiente palabra tarde", () => {
    const r = buildSubtitleEvents(mk([["casa", 1.0, 1.2], ["luego", 3.0, 3.4]]), 10, DEFAULT_ESTILO);
    expect(span(r.eventos[0]!)[1]).toBeCloseTo(1.35, 3);
  });

  it("nunca más de maxPorTrozo palabras juntas", () => {
    const r = buildSubtitleEvents(mk([["a", 1.0, 1.05], ["b", 1.05, 1.1], ["c", 1.1, 1.15], ["d", 1.15, 1.2], ["casa", 1.2, 1.6]]), 10, DEFAULT_ESTILO);
    expect(r.eventos.map((e) => e.texto)).toEqual(["a b", "c d", "casa"]);
  });

  it("degenerado: palabras con el mismo inicio no se juntan de más ni dejan un subtítulo vacío", () => {
    const r = buildSubtitleEvents(mk([["a", 2, 2], ["b", 2, 2], ["c", 2, 2], ["d", 2, 2.2], ["e", 3, 3.3]]), 10, DEFAULT_ESTILO);
    for (const e of r.eventos) expect(e.palabras.length).toBeLessThanOrEqual(2);
    expect(r.eventos.flatMap((e) => e.palabras)).toEqual([0, 1, 2, 3, 4]);
    r.eventos.forEach((e, k) => {
      expect(e.fin - e.inicio).toBeGreaterThanOrEqual(0.04 - 1e-9);
      if (r.eventos[k + 1]) expect(e.fin).toBeLessThanOrEqual(r.eventos[k + 1]!.inicio + 1e-9);
    });
  });

  it("foco 2: una palabra larga no dura más que maxS ni empuja a la siguiente", () => {
    const r = buildSubtitleEvents(mk([["habitaciones", 1.0, 2.4], ["luego", 2.4, 2.9]]), 10, DEFAULT_ESTILO);
    expect(span(r.eventos[0]!)[0]).toBeCloseTo(0.97, 3);
    expect(span(r.eventos[0]!)[1]).toBeCloseTo(1.57, 3);
    expect(span(r.eventos[1]!)[0]).toBeCloseTo(2.37, 3);
  });

  it("foco 5: una sola palabra y la última palabra pegada al final", () => {
    const one = buildSubtitleEvents(mk([["hola", 0.5, 0.9]]), 5, DEFAULT_ESTILO);
    expect(one.eventos).toHaveLength(1);
    expect(span(one.eventos[0]!)[0]).toBeCloseTo(0.47, 3);
    expect(span(one.eventos[0]!)[1]).toBeCloseTo(1.05, 3);
    const end = buildSubtitleEvents(mk([["fin", 9.9, 10.0]]), 10, DEFAULT_ESTILO);
    expect(span(end.eventos[0]!)[0]).toBeCloseTo(9.87, 3);
    expect(span(end.eventos[0]!)[1]).toBeCloseTo(10, 3);
    const zero = buildSubtitleEvents(mk([["ya", 0, 0.4]]), 5, DEFAULT_ESTILO);
    expect(zero.eventos[0]!.inicio).toBe(0);
  });

  it("sin palabras no hay subtítulos", () => {
    expect(buildSubtitleEvents([], 10, DEFAULT_ESTILO)).toEqual({ eventos: [], omitidas: [], fusionadas: 0 });
  });

  it("una palabra que es solo puntuación se omite y se reporta", () => {
    const r = buildSubtitleEvents(mk([["uno", 1, 1.4], ["—", 1.5, 1.6], ["dos", 2, 2.4]]), 10, DEFAULT_ESTILO);
    expect(r.omitidas).toEqual([1]);
    expect(r.eventos.map((e) => e.palabras)).toEqual([[0], [2]]);
    // su tiempo no alarga el subtítulo anterior ni crea otro
    expect(span(r.eventos[0]!)[1]).toBeCloseTo(1.55, 3);
  });

  it("nada está escrito a mano: cambiar el estilo cambia el resultado", () => {
    const estilo: EstiloVideo = structuredClone(DEFAULT_ESTILO);
    estilo.subtitulos.palabra = { ...estilo.subtitulos.palabra, legibleS: 0.4, palabraCortaLetras: 5, maxPorTrozo: 3, maxS: 0.8, adelantoS: 0, sostenS: 0.2 };
    const r = buildSubtitleEvents(mk([["uno", 1.0, 1.3], ["dos", 1.3, 1.6], ["casa", 1.6, 2.0], ["luego", 4, 4.4]]), 10, estilo);
    expect(r.eventos.map((e) => e.texto)).toEqual(["uno dos casa", "luego"]);
    expect(span(r.eventos[0]!)[0]).toBeCloseTo(1.0, 3);
    expect(span(r.eventos[0]!)[1]).toBeCloseTo(1.8, 3);
  });

  it("el tamaño de letra sale del texto de cada subtítulo", () => {
    const r = buildSubtitleEvents(mk([["a".repeat(24), 1, 1.6]]), 10, DEFAULT_ESTILO);
    expect(r.eventos[0]!.fontPx).toBe(47);
  });

  it("propiedades sobre muchas tomas seudoaleatorias, con empates y palabras cortas", () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
    const { maxS } = DEFAULT_ESTILO.subtitulos.palabra;
    const maxGroup = DEFAULT_ESTILO.subtitulos.palabra.maxPorTrozo;
    const texts = ["de", "la", "y", "un", "casa", "habitación", "—", "sí", "350", "remodelada"];
    for (let run = 0; run < 400; run++) {
      let t = 0.2;
      const rows: [string, number, number][] = [];
      const n = 5 + Math.floor(rnd() * 40);
      for (let k = 0; k < n; k++) {
        t += rnd() < 0.35 ? 0 : rnd() < 0.3 ? rnd() * 0.05 : 0.05 + rnd() * 0.8;
        rows.push([texts[Math.floor(rnd() * texts.length)] as string, t, t + (rnd() < 0.2 ? 0 : 0.03 + rnd() * 0.9)]);
      }
      const words = mk(rows);
      const dur = Math.max(...rows.map((r) => r[2])) + (rnd() < 0.5 ? 0 : 0.2);
      const { eventos, omitidas } = buildSubtitleEvents(words, dur, DEFAULT_ESTILO);
      eventos.forEach((e, k) => {
        expect(e.fin - e.inicio).toBeGreaterThanOrEqual(0.04 - 1e-9);
        expect(e.fin - e.inicio).toBeLessThanOrEqual(maxS + 1e-9);
        expect(e.palabras.length).toBeLessThanOrEqual(maxGroup);
        const next = eventos[k + 1];
        if (next) expect(e.fin).toBeLessThanOrEqual(next.inicio + 1e-9);
      });
      if (eventos.length > 0) expect(eventos[eventos.length - 1]!.fin).toBeLessThanOrEqual(dur + 1e-9);
      const all = [...eventos.flatMap((e) => e.palabras), ...omitidas].sort((a, b) => a - b);
      expect(all).toEqual(words.map((w) => w.i));
    }
  });
});

describe("buildSubtitleEvents: por frase y palabra clave", () => {
  const frase = (n: number, patch: (e: EstiloVideo) => void = () => {}): EstiloVideo => {
    const e = structuredClone(DEFAULT_ESTILO);
    e.subtitulos.modo = "frase";
    e.subtitulos.frase = { maxPalabras: n, maxS: 2.5 };
    patch(e);
    return e;
  };
  const FIVE = mk([["tengo", 1.0, 1.4], ["una", 1.5, 1.9], ["casa", 2.0, 2.4], ["nueva", 2.5, 2.9], ["bonita", 3.0, 3.4]]);

  it("junta hasta N palabras seguidas y cubre todas una sola vez, sin pisarse", () => {
    const r = buildSubtitleEvents(FIVE, 10, frase(2));
    expect(r.eventos.map((e) => e.texto)).toEqual(["tengo", "una casa", "nueva bonita"]);
    expect(r.eventos.flatMap((e) => e.palabras)).toEqual([0, 1, 2, 3, 4]);
    r.eventos.forEach((e, k) => {
      const next = r.eventos[k + 1];
      if (next) expect(e.fin).toBeLessThanOrEqual(next.inicio + 1e-9);
    });
    expect(r.fusionadas).toBe(4);
  });

  it("una palabra que termina la oración cierra la frase", () => {
    const r = buildSubtitleEvents(mk([["tengo", 1.0, 1.4], ["casa.", 1.5, 1.9], ["ven", 2.0, 2.4], ["hoy", 2.5, 2.9]]), 10, frase(3));
    expect(r.eventos.map((e) => e.texto)).toEqual(["tengo casa", "ven hoy"]);
  });

  it("una pausa más larga que sostenS cierra la frase", () => {
    const r = buildSubtitleEvents(mk([["tengo", 1.0, 1.4], ["una", 1.5, 1.9], ["casa", 2.6, 3.0]]), 10, frase(3));
    expect(r.eventos.map((e) => e.texto)).toEqual(["tengo una", "casa"]);
  });

  it("una frase nunca dura más que frase.maxS", () => {
    const r = buildSubtitleEvents(mk([["uno", 1.0, 1.4], ["dos", 1.5, 1.9], ["tres", 2.0, 2.4], ["cuatro", 2.5, 2.9]]), 10, frase(4, (e) => (e.subtitulos.frase.maxS = 1)));
    r.eventos.forEach((e) => expect(e.fin - e.inicio).toBeLessThanOrEqual(1 + 1e-9));
    expect(r.eventos.flatMap((e) => e.palabras)).toEqual([0, 1, 2, 3]);
    expect(r.eventos.length).toBeGreaterThan(1);
  });

  it("maxPalabras 1 es una palabra por subtítulo, sin juntar las rápidas", () => {
    const r = buildSubtitleEvents(mk([["de", 1.0, 1.1], ["casa", 1.1, 1.5]]), 10, frase(1));
    expect(r.eventos.map((e) => e.texto)).toEqual(["de", "casa"]);
    expect(r.fusionadas).toBe(0);
  });

  it("una frase no termina en palabra funcional: «techo de con» + «casa» pasa a «techo» + «de con casa»", () => {
    const r = buildSubtitleEvents(mk([["techo", 1.0, 1.4], ["de", 1.5, 1.7], ["con", 1.8, 2.0], ["casa", 2.1, 2.5]]), 10, frase(3));
    expect(r.eventos.map((e) => e.texto)).toEqual(["techo", "de con casa"]);
    expect(r.eventos.flatMap((e) => e.palabras)).toEqual([0, 1, 2, 3]);
  });

  it("un final funcional mueve su última palabra al grupo siguiente si cabe", () => {
    const r = buildSubtitleEvents(mk([["vendemos", 1.0, 1.4], ["casas", 1.5, 1.9], ["de", 2.0, 2.2], ["lujo", 2.3, 2.7]]), 10, frase(3));
    expect(r.eventos.map((e) => e.texto)).toEqual(["vendemos casas", "de lujo"]);
  });

  it("una palabra funcional sola se junta con la siguiente", () => {
    const r = buildSubtitleEvents(mk([["tengo", 1.0, 1.4], ["casa.", 1.5, 1.9], ["y", 3.0, 3.1], ["tecnología", 3.2, 3.8]]), 10, frase(3));
    expect(r.eventos.map((e) => e.texto)).toEqual(["tengo casa", "y tecnología"]);
  });

  it("una funcional sola al final (sin siguiente) se junta con la anterior; «con» también cuenta; «uno o dos» no pierde su «o»", () => {
    const r = buildSubtitleEvents(mk([["casa", 1.0, 1.4], ["lista", 1.5, 1.9], ["con", 3.0, 3.2]]), 10, frase(3));
    expect(r.eventos.map((e) => e.texto)).toEqual(["casa lista con"]);
    const uno = buildSubtitleEvents(mk([["uno", 1.0, 1.3], ["o", 1.35, 1.5], ["dos", 3.0, 3.3]]), 10, frase(2));
    expect(uno.eventos.map((e) => e.texto)).toEqual(["uno o", "dos"]);
  });

  it("si juntarla rompería maxPalabras o frase.maxS, se deja como está", () => {
    expect(buildSubtitleEvents(mk([["de", 1.0, 1.1], ["casa", 1.1, 1.5]]), 10, frase(1)).eventos.map((e) => e.texto)).toEqual(["de", "casa"]);
    const largo = buildSubtitleEvents(mk([["casa", 1.0, 1.4], ["de", 1.5, 1.7], ["lujo", 3.2, 3.6]]), 10, frase(3, (e) => (e.subtitulos.frase.maxS = 1.0)));
    expect(largo.eventos.flatMap((e) => e.palabras)).toEqual([0, 1, 2]);
  });

  it("si el grupo siguiente está lleno, el conector pasa igual y el desborde sigue corriendo (nunca queda «que de» al final)", () => {
    const dichos = "me parece muy maravilloso que de pequeña ella pueda acercarse a otro idioma también esto de una manera divertida".split(" ");
    const words = mk(dichos.map((t, k) => [t, 1 + k * 0.4, 1.35 + k * 0.4] as [string, number, number]));
    for (const n of [3, 4]) {
      const r = buildSubtitleEvents(words, 20, frase(n));
      expect(r.eventos.flatMap((e) => e.palabras)).toEqual(words.map((w) => w.i));
      r.eventos.slice(0, -1).forEach((e) => expect(esPalabraFuncional(e.texto.split(" ").pop() as string), `${n}: «${e.texto}»`).toBe(false));
      r.eventos.forEach((e) => expect(e.palabras.length).toBeLessThanOrEqual(n));
    }
  });

  it("también cuentan sus, les, este, esas, muy, sin, sobre y como (nunca cierran un subtítulo)", () => {
    const r = buildSubtitleEvents(mk([["habilidades", 1.0, 1.4], ["que", 1.45, 1.6], ["les", 1.65, 1.8], ["sirven", 1.85, 2.3], ["parte", 2.35, 2.7], ["de", 2.75, 2.85], ["este", 2.9, 3.0], ["proyecto", 3.05, 3.5]]), 10, frase(3));
    r.eventos.slice(0, -1).forEach((e) => expect(esPalabraFuncional(e.texto.split(" ").pop() as string), e.texto).toBe(false));
  });

  it("una frase cabe en UNA línea: la que se pasaría de ancho se parte en frases más cortas (sin perder palabras)", () => {
    const e = frase(3, (x) => {
      x.subtitulos.tipografia.tamanoPx = 50;
      x.subtitulos.tipografia.minPx = 36;
      x.subtitulos.tipografia.letras = "minusculas";
    });
    const r = buildSubtitleEvents(mk([["extraordinariamente", 1.0, 1.4], ["espectacularmente", 1.5, 1.9], ["encontramos", 2.0, 2.4], ["espacios", 2.5, 2.9], ["rodeados", 3.0, 3.4]]), 10, e);
    const { izquierdaPx, derechaPx } = e.subtitulos.zonasSeguras;
    const ancho = e.lienzo.ancho - izquierdaPx - derechaPx;
    r.eventos.forEach((ev) => expect([...ev.texto].length * 0.7 * ev.fontPx).toBeLessThanOrEqual(ancho + 1e-9));
    expect(r.eventos.flatMap((ev) => ev.palabras)).toEqual([0, 1, 2, 3, 4]);
    expect(r.eventos.length).toBeGreaterThan(2);
    expect(r.eventos[0]!.texto).toBe("extraordinariamente");
  });

  it("«encontramos espacios rodeados» entra en una línea (achicando la letra, sin pasar de minPx)", () => {
    const e = frase(3, (x) => {
      x.subtitulos.tipografia.tamanoPx = 50;
      x.subtitulos.tipografia.minPx = 36;
    });
    const r = buildSubtitleEvents(mk([["encontramos", 1.0, 1.4], ["espacios", 1.5, 1.9], ["rodeados", 2.0, 2.4]]), 10, e);
    expect(r.eventos.map((ev) => ev.texto)).toEqual(["encontramos espacios rodeados"]);
    expect(r.eventos[0]!.fontPx).toBeGreaterThanOrEqual(36);
    expect(29 * 0.7 * r.eventos[0]!.fontPx).toBeLessThanOrEqual(800);
  });

  it("las marcas sin letras se omiten y todo lo demás sigue cubierto", () => {
    const r = buildSubtitleEvents(mk([["tengo", 1.0, 1.4], ["—", 1.4, 1.45], ["casa", 1.5, 1.9]]), 10, frase(3));
    expect(r.omitidas).toEqual([1]);
    expect(r.eventos.map((e) => e.texto)).toEqual(["tengo casa"]);
  });

  it("clave: una cifra marca el subtítulo solo si el estilo tiene acento con cifras", () => {
    const words = mk([["tengo", 1.0, 1.4], ["350", 1.5, 1.9], ["casas", 2.0, 2.4]]);
    const withAcento = (cifras: boolean) => {
      const e = structuredClone(DEFAULT_ESTILO);
      e.subtitulos.acento = { color: "#FFD400", cifras };
      return e;
    };
    expect(buildSubtitleEvents(words, 10, withAcento(true)).eventos.map((e) => e.clave)).toEqual([false, true, false]);
    expect(buildSubtitleEvents(words, 10, withAcento(false)).eventos.map((e) => e.clave)).toEqual([false, false, false]);
    expect(buildSubtitleEvents(words, 10, DEFAULT_ESTILO).eventos.map((e) => e.clave)).toEqual([false, false, false]);
  });
});

describe("buildSubtitleEvents con vocabulario", () => {
  it("el subtítulo muestra la ortografía de la marca", () => {
    const r = buildSubtitleEvents(mk([["en", 1.0, 1.3], ["la", 1.4, 1.6], ["Prahera", 1.7, 2.3]]), 10, DEFAULT_ESTILO, { correcciones: { prahera: "pradera" }, nombres: [] });
    expect(r.eventos.map((e) => e.texto.toLowerCase()).join(" ")).toContain("pradera");
    expect(r.eventos.map((e) => e.texto.toLowerCase()).join(" ")).not.toContain("prahera");
  });
});

describe("palabras que no cierran un subtítulo", () => {
  it("solo los conectores que nunca terminan una frase", () => {
    for (const w of ["de", "del", "con", "y", "en", "que", "la", "el", "los", "las", "un", "una", "por", "para", "al", "De", "que,", "sus", "les", "este", "esas", "muy", "sin", "sobre", "como"]) expect(esPalabraFuncional(w), w).toBe(true);
  });
  it("«a e o u lo te se me» pueden terminar una frase («uno o dos», «dímelo», «ven a verlo»): no son conectores", () => {
    for (const w of ["a", "e", "o", "u", "lo", "te", "se", "me", "le", "su", "mi", "tu"]) expect(esPalabraFuncional(w), w).toBe(false);
  });
});
