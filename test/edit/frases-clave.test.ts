import { describe, expect, it } from "vitest";
import { esModificador, fraseDesde, llamadaFinal, lugaresClave } from "../../src/edit/frases-clave.ts";
import type { Word } from "../../src/edit/schemas.ts";

/** Words one every 0.4 s; a trailing comma or period in the text stays in the word, as the transcriber leaves it. */
const mk = (txt: string): Word[] => txt.split(" ").map((texto, i) => ({ i, texto, inicio: Math.round(i * 0.4 * 100) / 100, fin: Math.round((i * 0.4 + 0.3) * 100) / 100 }));
const forma = (w: Word[], l: { i: number; n?: number; chica: boolean }[] | null) =>
  l === null ? null : l.map((x) => `${x.chica ? "·" : "#"}${w.slice(x.i, x.i + (x.n ?? 1)).map((y) => y.texto).join(" ")}`).join(" | ");

describe("esModificador", () => {
  it("adjetivos conocidos y por terminación; no los sustantivos", () => {
    for (const t of ["exterior", "inferior", "integral", "especiales", "abierta", "disponible", "espectacular", "equipada", "exclusivo"]) expect(esModificador(t), t).toBe(true);
    for (const t of ["cocina", "piscina", "barbecue", "naturaleza", "piso", "club", "casa", "lado"]) expect(esModificador(t), t).toBe(false);
  });
});

describe("fraseDesde: una frase corta con jerarquía, nunca un adjetivo suelto", () => {
  const w = mk("esta espectacular cabaña, con cocina integral abierta en el exterior y piso inferior ideal momentos especiales club de golf, un disponible rápidamente");
  const at = (t: string) => w.findIndex((x) => x.texto.startsWith(t));
  it("sustantivo + su adjetivo: «cocina» → cocina / integral", () => {
    expect(forma(w, fraseDesde(w, at("cocina")))).toBe("·cocina | #integral");
  });
  it("el adjetivo toma el sustantivo de antes: «inferior» → piso / inferior; «especiales» → momentos / especiales", () => {
    expect(forma(w, fraseDesde(w, at("inferior")))).toBe("·piso | #inferior");
    expect(forma(w, fraseDesde(w, at("especiales")))).toBe("·momentos | #especiales");
  });
  it("«exterior» con artículo delante: el / exterior", () => {
    expect(forma(w, fraseDesde(w, at("exterior")))).toBe("·el | #exterior");
  });
  it("el adjetivo antes del sustantivo: «cabaña» → espectacular / cabaña y «espectacular» (sin sustantivo antes) también", () => {
    expect(forma(w, fraseDesde(w, at("cabaña")))).toBe("·espectacular | #cabaña,");
    expect(forma(w, fraseDesde(w, at("espectacular")))).toBe("·espectacular | #cabaña,");
  });
  it("«club de golf»: «club de» chico y «golf» grande", () => {
    expect(forma(w, fraseDesde(w, at("club")))).toBe("·club de | #golf,");
  });
  it("un adjetivo sin sustantivo cerca no sale solo: se descarta", () => {
    expect(fraseDesde(w, at("disponible"))).toBeNull();
    expect(fraseDesde(w, at("abierta"))).toBeNull();
  });
  it("un adverbio nunca sale", () => {
    expect(fraseDesde(w, at("rápidamente"))).toBeNull();
  });
  it("no cruza una coma, un punto ni una pausa larga", () => {
    const v = mk("la cabaña, espectacular");
    expect(forma(v, fraseDesde(v, 1))).toBe("#cabaña,");
    const largo: Word[] = [{ i: 0, texto: "cocina", inicio: 0, fin: 0.4 }, { i: 1, texto: "integral", inicio: 2.0, fin: 2.5 }];
    expect(forma(largo, fraseDesde(largo, 0))).toBe("#cocina");
  });
  it("un sustantivo sin adjetivo al lado queda solo", () => {
    const v = mk("hay barbecue para todos");
    expect(forma(v, fraseDesde(v, 1))).toBe("#barbecue");
  });
});

describe("lugaresClave: nombres propios en frases, también en tramos hablados", () => {
  const w = mk("Te presentamos esta cabaña ubicada en el conjunto La Pradera, dentro del exclusivo condominio Ruitoque Golf Country Club. Cuenta con sala en Piedecuesta Santander.");
  it("«La Pradera», «Ruitoque Golf» y «Country Club», «Piedecuesta Santander»; no «Te» ni «Cuenta»", () => {
    expect(lugaresClave(w).map((l) => forma(w, l))).toEqual(["·La | #Pradera,", "·Ruitoque | #Golf", "·Country | #Club.", "·Piedecuesta | #Santander."]);
  });
  it("un nombre solo es un bloque de una línea; tres nombres seguidos, uno solo", () => {
    const v = mk("queda en Ruitoque. cerca de Santander Colombia Sur y mucho");
    expect(lugaresClave(v).map((l) => forma(v, l))).toEqual(["#Ruitoque.", "·Santander | #Colombia Sur"]);
  });
  it("«La Pradera Golf»: el artículo chico y los dos nombres grandes en una línea", () => {
    const v = mk("queda en La Pradera Golf club");
    expect(lugaresClave(v).map((l) => forma(v, l))).toEqual(["·La | #Pradera Golf"]);
  });
  it("el nombre que abre una oración no cuenta como lugar", () => {
    const v = mk("hola. Una casa linda");
    expect(lugaresClave(v)).toEqual([]);
  });
});

describe("lugaresClave: los nombres del vocabulario valen aunque Whisper los escriba en minúscula", () => {
  const NOMBRES = ["La Pradera", "Ruitoque", "Ariston", "KitchenAid", "Piedecuesta", "condominio"];
  it("«piedecuesta.» tras un punto sigue siendo un lugar si está en el vocabulario", () => {
    const w = mk("ubicada en Ruitoque Golf Country Club. piedecuesta. Cuentas con sala");
    expect(lugaresClave(w).map((l) => forma(w, l))).not.toContain("#piedecuesta.");
    expect(lugaresClave(w, NOMBRES).map((l) => forma(w, l))).toContain("#piedecuesta.");
  });
  it("mayúsculas y acentos no importan al buscar en el vocabulario", () => {
    const w = mk("queda cerca de la pradera y de ruitoque.");
    expect(lugaresClave(w, NOMBRES).map((l) => forma(w, l))).toEqual(["·la | #pradera", "#ruitoque."]);
  });
  it("un nombre común del vocabulario («condominio», en minúscula) no es un lugar, ni el «la» suelto", () => {
    const w = mk("dentro del condominio la propiedad tiene sala");
    expect(lugaresClave(w, NOMBRES)).toEqual([]);
  });
  it("sin vocabulario se queda como estaba", () => {
    const w = mk("queda en piedecuesta santander");
    expect(lugaresClave(w)).toEqual([]);
  });
});

describe("llamadaFinal: «contáctame y agendamos» es el cierre, con sus palabras", () => {
  it("el verbo de contacto (chico) y la acción que sigue (grande), saltando el «y»", () => {
    const w = mk("tiene sala. si te interesa contáctame y agendamos una visita");
    expect(forma(w, llamadaFinal(w))).toBe("·contáctame y | #agendamos");
  });
  it("sin un verbo de contacto en el final del video no hay llamada", () => {
    const w = mk("contáctame hoy. tiene sala comedor cocina abierta con barbecue y mucha naturaleza alrededor");
    expect(llamadaFinal(w)).toBeNull();
  });
  it("si lo que sigue no se dice (el video termina), no se inventa", () => {
    const w = mk("tiene sala comedor cocina abierta. escríbenos");
    expect(llamadaFinal(w)).toBeNull();
  });
});
