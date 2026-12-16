import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Word } from "../../src/edit/schemas.ts";
import { FONDO_BAJO_DB, FONDO_BAJO_DOS_FRASES_DB, frasesConNivel, nivelesDePalabras, vozDeFondo } from "../../src/edit/voz-fondo.ts";

/** Words one after another from `desde`, 0.3 s each with 0.1 s between them. */
const frase = (textos: string[], desde: number, i0: number): Word[] => textos.map((texto, k) => ({ i: i0 + k, texto, inicio: desde + k * 0.4, fin: desde + k * 0.4 + 0.3 }));
const texto = (palabras: Word[], q: { desde: number; hasta: number }) => palabras.filter((w) => w.i >= q.desde && w.i <= q.hasta).map((w) => w.texto).join(" ");

describe("nivelesDePalabras", () => {
  const rate = 48000;
  const tono = (amp: number, n: number) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * 220 * i) / rate));

  it("mide cada palabra en su tramo: una dicha a la décima parte de amplitud queda 20 dB abajo", () => {
    const voz = new Float32Array(2 * rate);
    voz.set(tono(0.2, rate), 0);
    voz.set(tono(0.02, rate), rate);
    const [a, b] = nivelesDePalabras(voz, rate, [{ inicio: 0.1, fin: 0.9 }, { inicio: 1.1, fin: 1.9 }]);
    expect(a! - b!).toBeCloseTo(20, 0);
    expect(a!).toBeCloseTo(-17, 0);
  });

  it("una palabra que Whisper estiró sobre un silencio se mide por su voz, no por el silencio", () => {
    const voz = new Float32Array(2 * rate);
    voz.set(tono(0.2, rate), 0);
    const [entera, estirada] = nivelesDePalabras(voz, rate, [{ inicio: 0.1, fin: 0.9 }, { inicio: 0.4, fin: 1.6 }]);
    expect(Math.abs(entera! - estirada!)).toBeLessThan(1);
  });

  it("una palabra sin duración o fuera del audio no tiene nivel", () => {
    expect(nivelesDePalabras(new Float32Array(rate), rate, [{ inicio: 0.5, fin: 0.5 }, { inicio: 3, fin: 4 }])).toEqual([-Infinity, -Infinity]);
  });
});

describe("vozDeFondo", () => {
  // A presenter take with a chat behind the camera in the middle, as in the La Pradera footage.
  const presenta = frase(["Te", "presentamos", "esta", "espectacular", "cabaña", "en", "La", "Pradera"], 0, 0);
  const charla = frase(["¿Vas", "a", "hacerle", "ejercicio?"], 4.5, 8);
  const sigue = frase(["Cuenta", "con", "370", "metros", "cuadrados"], 7, 12);
  const palabras = [...presenta, ...charla, ...sigue];
  const niveles = (fondo: number) => [...presenta.map(() => -20), ...charla.map(() => fondo), ...sigue.map(() => -21)];

  it("quita la frase dicha muy por debajo de la voz principal y deja lo de la presentadora", () => {
    const q = vozDeFondo({ palabras, nivelesDb: niveles(-31) });
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ desde: 8, hasta: 11, tipo: "voz-de-fondo" });
    expect(q[0]!.motivo).toContain("¿Vas a hacerle ejercicio?");
    expect(q[0]!.motivo.length).toBeLessThanOrEqual(200);
  });

  it("una frase apenas más baja (menos del umbral) se queda: la gente no habla siempre igual de fuerte", () => {
    expect(vozDeFondo({ palabras, nivelesDb: niveles(-20 - (FONDO_BAJO_DB - 1.5)) })).toEqual([]);
  });

  it("los números y los nombres de la presentadora nunca se tocan por estar en una frase normal", () => {
    const q = vozDeFondo({ palabras, nivelesDb: niveles(-31) });
    const quitadas = new Set(q.flatMap((x) => palabras.filter((w) => w.i >= x.desde && w.i <= x.hasta).map((w) => w.texto)));
    for (const t of ["370", "Pradera", "metros"]) expect(quitadas.has(t)).toBe(false);
  });

  it("una toma de una sola frase no tiene con qué compararse: no se quita nada", () => {
    expect(vozDeFondo({ palabras: presenta, nivelesDb: presenta.map(() => -35) })).toEqual([]);
  });

  it("si más de la mitad de la toma quedaría como voz de fondo, el nivel no está separando voces y no se quita nada", () => {
    const corta = frase(["Hola", "mira"], 0, 0);
    const larga = frase(["esto", "es", "lo", "que", "se", "oye", "lejos"], 2, 2);
    const todas = [...corta, ...larga];
    // The median is the long quiet phrase itself, so nothing is "below the main voice"; and the loud one is never removed.
    expect(vozDeFondo({ palabras: todas, nivelesDb: [...corta.map(() => -20), ...larga.map(() => -32)] })).toEqual([]);
    const tres = [...frase(["uno", "dos", "tres"], 0, 0), ...frase(["a", "b"], 2, 3), ...frase(["c", "d"], 4, 5)];
    expect(vozDeFondo({ palabras: tres, nivelesDb: [-20, -20, -20, -30, -30, -31, -31] })).toEqual([]);
  });

  it("cada toma se compara con su propia voz: la unión las deja a todas igual de fuertes", () => {
    const a = frase(["una", "toma", "fuerte", "y", "clara"], 0, 0);
    const b1 = frase(["otra", "toma", "más", "baja", "entera"], 10, 5);
    const b2 = frase(["dos", "tres"], 13, 10);
    const b3 = frase(["y", "sigue", "igual", "de", "baja"], 15, 12);
    const todas = [...a, ...b1, ...b2, ...b3];
    const nivelesDb = [...a.map(() => -14), ...b1.map(() => -22), ...b2.map(() => -29), ...b3.map(() => -22)];
    const tomas = [{ ini: 0, fin: 10 }, { ini: 10, fin: 20 }];
    const q = vozDeFondo({ palabras: todas, nivelesDb, tomas });
    expect(q.map((x) => texto(todas, x))).toEqual(["dos tres"]);
    // Without the take spans the second take as a whole would look quiet next to the first.
    expect(frasesConNivel({ palabras: todas, nivelesDb, tomas })).toHaveLength(4);
  });

  describe("no confundir a la presentadora hablando más suave con una voz de fondo", () => {
    const abre = frase(["Esta", "casa", "tiene", "todo", "lo", "que", "buscas"], 0, 0);
    const cierra = frase(["Escríbeme", "y", "la", "vemos"], 4, 7);
    const dos = [...abre, ...cierra];
    const n2 = (baja: number) => [...abre.map(() => -20), ...cierra.map(() => baja)];

    it("el umbral deja margen: 5,5 dB más bajo todavía es la misma persona", () => {
      expect(FONDO_BAJO_DB).toBeGreaterThanOrEqual(6);
      expect(FONDO_BAJO_DB).toBeLessThanOrEqual(7);
      expect(vozDeFondo({ palabras, nivelesDb: niveles(-25.5) })).toEqual([]);
    });

    it("un comentario corto (hasta 3 palabras) sale desde 5 dB: el «¡Undo así!» de La Pradera midió 5,7 dB abajo con otra transcripción", () => {
      const a = frase(["La", "propiedad", "tiene", "un", "disponible."], 0, 0);
      const b = frase(["¡Undo", "así!"], 3.2, 5);
      const c = frase(["La", "propiedad", "tiene", "un", "disponible", "en", "el", "piso", "inferior,", "ideal", "para", "adaptar", "según", "tus"], 5, 7);
      const t = [...a, ...b, ...c];
      const q = vozDeFondo({ palabras: t, nivelesDb: [...a.map(() => -21.1), -26, -26, ...c.map(() => -20.3)] });
      expect(q.map((x) => texto(t, x))).toEqual(["¡Undo así!"]);
      // the same 5,7 dB on a whole sentence is the presenter saying a line softly
      expect(vozDeFondo({ palabras: t, nivelesDb: [...a.map(() => -26), -20.3, -20.3, ...c.map(() => -20.3)] })).toEqual([]);
    });

    it("con solo dos frases en la toma hay poco con qué comparar: 7 dB más bajo se queda", () => {
      const conteo = frase(["dos", "tres"], 0, 0);
      const habla = frase(["Cuenta", "con", "370", "metros", "cuadrados"], 2, 2);
      const t = [...conteo, ...habla];
      expect(vozDeFondo({ palabras: t, nivelesDb: [-27, -27, -20, -20, -20, -20, -20] })).toEqual([]);
      // the same gap with a third phrase to compare with is background speech
      const mas = [...t, ...frase(["en", "el", "primer", "nivel"], 5, 7)];
      expect(vozDeFondo({ palabras: mas, nivelesDb: [-27, -27, -20, -20, -20, -20, -20, -20, -20, -20, -20] }).map((x) => texto(mas, x))).toEqual(["dos tres"]);
    });

    it("con dos frases solo sale lo que está lejísimos del micrófono (el «1, 2, 3» de La Pradera estaba 17 dB abajo)", () => {
      expect(FONDO_BAJO_DOS_FRASES_DB).toBeGreaterThanOrEqual(10);
      const conteo = frase(["1,", "2,", "3"], 0, 0);
      const habla = frase(["Cuenta", "con", "370", "metros", "cuadrados"], 2, 3);
      const t = [...conteo, ...habla];
      expect(vozDeFondo({ palabras: t, nivelesDb: [-37, -37, -37, -20, -20, -20, -20, -20] }).map((x) => texto(t, x))).toEqual(["1, 2, 3"]);
    });

    it("la última frase de la última toma nunca se quita: es el cierre de la presentadora, aunque lo diga muy bajo", () => {
      expect(vozDeFondo({ palabras: dos, nivelesDb: n2(-40) })).toEqual([]);
      const medio = frase(["mira", "esto"], 3.5, 7);
      const fin = frase(["Escríbeme", "y", "la", "vemos"], 6, 9);
      const tres = [...abre, ...medio, ...fin];
      const q = vozDeFondo({ palabras: tres, nivelesDb: [...abre.map(() => -20), -30, -30, ...fin.map(() => -30)] });
      expect(q.map((x) => texto(tres, x))).toEqual(["mira esto"]);
    });

    it("la última frase de una toma que no es la final sí se puede quitar", () => {
      const a1 = frase(["Esta", "casa", "tiene", "todo"], 0, 0);
      const a2 = frase(["lo", "que", "buscas", "hoy"], 2, 4);
      const a3 = frase(["¿quedó", "bien?"], 4, 8);
      const b = frase(["Escríbeme", "y", "la", "vemos"], 10, 10);
      const t = [...a1, ...a2, ...a3, ...b];
      const q = vozDeFondo({ palabras: t, nivelesDb: [...a1.map(() => -20), ...a2.map(() => -20), -31, -31, ...b.map(() => -20)], tomas: [{ ini: 0, fin: 10 }, { ini: 10, fin: 20 }] });
      expect(q.map((x) => texto(t, x))).toEqual(["¿quedó bien?"]);
    });
  });

  it("una palabra estirada sobre silencio total no es voz de fondo (de eso se ocupa el corte de silencios)", () => {
    const q = vozDeFondo({ palabras, nivelesDb: niveles(-Infinity) });
    expect(q).toEqual([]);
  });

  describe("las tomas de La Pradera (palabras y niveles medidos de verdad)", () => {
    const fx = JSON.parse(readFileSync(new URL("./fixtures/tomas-la-pradera.json", import.meta.url), "utf8")) as {
      tomas: { archivo: string; ini: number; fin: number; esperado: string }[];
      palabras: Word[];
      nivelesDb: number[];
    };
    const habladas = fx.tomas.filter((t) => t.esperado === "hablando");
    const enHabladas = (w: Word) => habladas.some((t) => w.inicio >= t.ini && w.inicio < t.fin);
    const idx = fx.palabras.map((w, k) => (enHabladas(w) ? k : -1)).filter((k) => k >= 0);
    const palabrasH = idx.map((k) => fx.palabras[k]!);
    const q = vozDeFondo({ palabras: palabrasH, nivelesDb: idx.map((k) => fx.nivelesDb[k]!), tomas: habladas });

    it("quita el conteo y el comentario dichos detrás de la cámara", () => {
      expect(q.map((x) => texto(palabrasH, x))).toEqual(["¡Undo así!", "2, 3"]);
    });

    it("no toca ni una palabra del guion de la presentadora", () => {
      const quitadas = q.flatMap((x) => palabrasH.filter((w) => w.i >= x.desde && w.i <= x.hasta).map((w) => w.texto));
      expect(quitadas).toHaveLength(4);
      const queda = palabrasH.filter((w) => !q.some((x) => w.i >= x.desde && w.i <= x.hasta)).map((w) => w.texto).join(" ");
      for (const t of ["La Pradera", "Ruitoque", "Piedecuesta, Santander", "370 metros cuadrados", "Ariston y KitchenAid", "3500 millones de pesos", "agendamos una visita"]) expect(queda).toContain(t);
    });
  });
});
