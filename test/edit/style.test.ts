import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { editConfigFromEnv } from "../../src/edit/config.ts";
import { APOYO_DEFECTO, CARRUSEL_DEFECTO, DEFAULT_ESTILO, EstiloVideoSchema, GRAFICOS_DEFECTO, huellaApoyo, huellaCarrusel, PALABRA_DETRAS_DEFECTO, RECORTE_DEFECTO, SONIDO_DEFECTO, huellaGraficos, huellaOf, huellaRecorte, huellaSonido, loadEstilo, parseEstilo, resolveFontFile } from "../../src/edit/style.ts";
import { listFonts } from "../../src/edit/font-map.ts";

/** Fingerprint of brand/estilo-video.json before the richer schema existed: it must never move. */
const HUELLA_PRIMER_CLIENTE = "73669ebfe84eb20247ea9e0a58bf042616fb00455349709322a36e637f253a54";

const clone = () => structuredClone(DEFAULT_ESTILO) as Record<string, any>;

describe("EstiloVideoSchema", () => {
  it("acepta el estilo por defecto", () => {
    expect(() => EstiloVideoSchema.parse(DEFAULT_ESTILO)).not.toThrow();
  });
  it("el archivo del primer cliente trae sus números", () => {
    const s = parseEstilo(JSON.parse(readFileSync("brand/estilo-video.json", "utf8"))).subtitulos;
    expect(s).toMatchObject({
      zona: { arribaPx: 1056, abajoPx: 1248 },
      zonasSeguras: { arribaPx: 220, abajoPx: 380, izquierdaPx: 140, derechaPx: 140 },
      palabra: { legibleS: 0.15, maxS: 0.6, maxPorTrozo: 2, palabraCortaLetras: 3, sostenS: 0.15 },
      tipografia: { familia: "Poppins", peso: 600, tamanoPx: 56, letras: "minusculas" },
      color: "#FFFFFF",
      sombra: { x: 0, y: 4, desenfoquePx: 24, color: "#000000", opacidad: 0.35 },
      caja: null,
      acento: null,
    });
  });
  it("tamaño de letra: 48 y 64 sí, 20 no, minPx mayor que tamanoPx no", () => {
    for (const px of [48, 64]) {
      const e = clone();
      e.subtitulos.tipografia.tamanoPx = px;
      expect(() => parseEstilo(e)).not.toThrow();
    }
    const small = clone();
    small.subtitulos.tipografia.tamanoPx = 20;
    expect(() => parseEstilo(small)).toThrow();
    const bad = clone();
    bad.subtitulos.tipografia.minPx = 80;
    expect(() => parseEstilo(bad)).toThrow();
  });
  it("el archivo del primer cliente sigue valiendo y su huella no se movió", async () => {
    const parsed = parseEstilo(JSON.parse(readFileSync("brand/estilo-video.json", "utf8")));
    expect(parsed.subtitulos.contorno).toBeNull();
    expect(parsed.subtitulos.frase).toEqual({ maxPalabras: 3, maxS: 2.5 });
    expect(huellaOf(parsed)).toBe(HUELLA_PRIMER_CLIENTE);
    expect((await loadEstilo("brand/estilo-video.json")).huella).toBe(HUELLA_PRIMER_CLIENTE);
    expect(huellaOf(DEFAULT_ESTILO)).toBe(HUELLA_PRIMER_CLIENTE);
  });
  it("acepta caja, color de palabra clave, contorno, frases y las tres entradas", () => {
    const e = clone();
    e.subtitulos.caja = { color: "#000000", opacidad: 0.6, padXPx: 24, padYPx: 12, radioPx: 16 };
    e.subtitulos.acento = { color: "#FFD400" };
    e.subtitulos.contorno = { color: "#000000", anchoPx: 6 };
    e.subtitulos.modo = "frase";
    e.subtitulos.frase = { maxPalabras: 2 };
    const s = parseEstilo(e).subtitulos;
    expect(s.acento).toEqual({ color: "#FFD400", cifras: true });
    expect(s.frase).toEqual({ maxPalabras: 2, maxS: 2.5 });
    for (const tipo of ["ninguna", "aparecer", "subir", "pop"]) {
      const x = clone();
      x.subtitulos.entrada.tipo = tipo;
      expect(parseEstilo(x).subtitulos.entrada.tipo).toBe(tipo);
    }
  });
  it("rechaza lo que no es una caja, un acento, un contorno o una entrada", () => {
    const bad = (patch: (e: Record<string, any>) => void) => {
      const e = clone();
      patch(e);
      expect(() => parseEstilo(e)).toThrow();
    };
    bad((e) => (e.subtitulos.acento = "#FF0000"));
    bad((e) => (e.subtitulos.caja = { color: "#000000" }));
    bad((e) => (e.subtitulos.caja = { color: "#000000", opacidad: 2, padXPx: 1, padYPx: 1, radioPx: 1 }));
    bad((e) => (e.subtitulos.contorno = { color: "#000000", anchoPx: 100 }));
    bad((e) => (e.subtitulos.entrada.tipo = "rebote"));
    bad((e) => (e.subtitulos.modo = "karaoke"));
    bad((e) => (e.subtitulos.frase = { maxPalabras: 9 }));
    bad((e) => (e.subtitulos.color = "#FFF"));
    bad((e) => (e.subtitulos.acento = { color: "amarillo" }));
  });
  it("la huella cambia con la caja, el modo o la entrada, pero no con los valores por defecto escritos a mano", () => {
    const base = huellaOf(DEFAULT_ESTILO);
    const withCaja = clone();
    withCaja.subtitulos.caja = { color: "#000000", opacidad: 0.6, padXPx: 24, padYPx: 12, radioPx: 16 };
    const withModo = clone();
    withModo.subtitulos.modo = "frase";
    const withEntrada = clone();
    withEntrada.subtitulos.entrada.tipo = "pop";
    for (const e of [withCaja, withModo, withEntrada]) expect(huellaOf(parseEstilo(e))).not.toBe(base);
    const explicit = clone();
    explicit.subtitulos.contorno = null;
    explicit.subtitulos.frase = { maxPalabras: 3, maxS: 2.5 };
    expect(huellaOf(parseEstilo(explicit))).toBe(base);
  });
  it("en modo palabra, la sección de frases no usada no cambia la huella; en modo frase sí", () => {
    const base = huellaOf(DEFAULT_ESTILO);
    const unused = clone();
    unused.subtitulos.frase = { maxPalabras: 5, maxS: 1.5 };
    expect(huellaOf(parseEstilo(unused))).toBe(base);
    expect(base).toBe(HUELLA_PRIMER_CLIENTE);
    const a = clone();
    a.subtitulos.modo = "frase";
    const b = clone();
    b.subtitulos.modo = "frase";
    b.subtitulos.frase = { maxPalabras: 5, maxS: 1.5 };
    expect(huellaOf(parseEstilo(a))).not.toBe(huellaOf(parseEstilo(b)));
  });
  it("la zona no puede entrar en las zonas seguras", () => {
    const top = clone();
    top.subtitulos.zona.arribaPx = 100;
    expect(() => parseEstilo(top)).toThrow(/zona\.arribaPx/);
    const bottom = clone();
    bottom.subtitulos.zona.abajoPx = 1600;
    expect(() => parseEstilo(bottom)).toThrow(/zona\.abajoPx/);
  });
  it("zonas seguras que no dejan ancho", () => {
    const e = clone();
    e.subtitulos.zonasSeguras.izquierdaPx = 600;
    e.subtitulos.zonasSeguras.derechaPx = 600;
    expect(() => parseEstilo(e)).toThrow(/izquierdaPx/);
  });
  it("el estilo por defecto usa la letra que viene con la herramienta y se encuentra en las carpetas de letras", async () => {
    const t = DEFAULT_ESTILO.subtitulos.tipografia;
    expect([t.familia, t.archivo]).toEqual(["Poppins", "Poppins-SemiBold.ttf"]);
    const found = await resolveFontFile({ archivo: t.archivo, roots: editConfigFromEnv({}).fontRoots });
    expect(found.endsWith(join("brand", "recursos", "fuentes", "Poppins-SemiBold.ttf"))).toBe(true);
  });
  it("los fps solo pueden ser los que HyperFrames acepta para un tramo (24, 25, 30 o 60)", () => {
    for (const fps of [24, 25, 30, 60]) {
      const e = clone();
      e.lienzo.fps = fps;
      expect(parseEstilo(e).lienzo.fps).toBe(fps);
    }
    for (const fps of [1, 12, 29, 50, 59]) {
      const e = clone();
      e.lienzo.fps = fps;
      expect(() => parseEstilo(e)).toThrow(/24, 25, 30 o 60/);
    }
  });
  it("los tiempos de palabra faltantes toman sus valores por defecto", () => {
    const e = clone();
    e.subtitulos.palabra = { maxS: 0.5 } as typeof e.subtitulos.palabra;
    expect(parseEstilo(e).subtitulos.palabra).toEqual({ legibleS: 0.15, maxS: 0.5, adelantoS: 0.03, maxPorTrozo: 2, palabraCortaLetras: 3, sostenS: 0.15 });
  });
  it("un archivo viejo con minS dice cómo se llama ahora", () => {
    const e = clone();
    e.subtitulos.palabra = { ...e.subtitulos.palabra, minS: 0.3 } as typeof e.subtitulos.palabra;
    expect(() => parseEstilo(e)).toThrow(/legibleS/);
  });
  it("tiempos de palabra y entrada", () => {
    const p = clone();
    p.subtitulos.palabra = { ...p.subtitulos.palabra, legibleS: 0.7, maxS: 0.6 };
    expect(() => parseEstilo(p)).toThrow();
    const r = clone();
    r.subtitulos.entrada.tipo = "rebote";
    expect(() => parseEstilo(r)).toThrow();
  });
  it("las secciones desconocidas pasan sin tocarse", () => {
    const out = parseEstilo({ ...DEFAULT_ESTILO, paleta: { x: 1 }, variantes: [] }) as Record<string, unknown>;
    expect(out.paleta).toEqual({ x: 1 });
    expect(out.variantes).toEqual([]);
  });
});

describe("graficos del estilo", () => {
  const withoutGraficos = () => {
    const e = clone();
    delete e.graficos;
    return e;
  };
  const bad = (patch: (e: Record<string, any>) => void, re?: RegExp) => {
    const e = clone();
    e.graficos = structuredClone(GRAFICOS_DEFECTO);
    patch(e);
    if (re) expect(() => parseEstilo(e)).toThrow(re);
    else expect(() => parseEstilo(e)).toThrow();
  };

  it("el archivo del primer cliente trae su sección graficos", () => {
    const g = parseEstilo(JSON.parse(readFileSync("brand/estilo-video.json", "utf8"))).graficos;
    expect(g.gancho.zona).toEqual({ arribaPx: 192, abajoPx: 672 });
    expect(g).toEqual(GRAFICOS_DEFECTO);
    expect(JSON.parse(readFileSync("brand/estilo-video.json", "utf8")).graficos).toBeDefined();
  });
  it("un archivo sin graficos toma los valores por defecto y la huella de subtítulos no se mueve", () => {
    const parsed = parseEstilo(withoutGraficos());
    expect(parsed.graficos).toEqual(GRAFICOS_DEFECTO);
    expect(DEFAULT_ESTILO.graficos).toEqual(GRAFICOS_DEFECTO);
    expect(huellaOf(parsed)).toBe(HUELLA_PRIMER_CLIENTE);
    const withIt = clone();
    withIt.graficos = structuredClone(GRAFICOS_DEFECTO);
    expect(huellaOf(parseEstilo(withIt))).toBe(HUELLA_PRIMER_CLIENTE);
    expect(huellaOf(DEFAULT_ESTILO)).toBe(HUELLA_PRIMER_CLIENTE);
  });
  it("huellaGraficos es estable, cambia con la zona del gancho y no con el color de los subtítulos", () => {
    const base = huellaGraficos(DEFAULT_ESTILO);
    expect(huellaGraficos(parseEstilo(clone()))).toBe(base);
    const zona = clone();
    zona.graficos = structuredClone(GRAFICOS_DEFECTO);
    zona.graficos.gancho.zona.arribaPx = 200;
    expect(huellaGraficos(parseEstilo(zona))).not.toBe(base);
    const color = clone();
    color.subtitulos.color = "#FFEE00";
    expect(huellaGraficos(parseEstilo(color))).toBe(base);
  });
  it("la zona del gancho no puede tocar la banda de subtítulos ni las zonas seguras", () => {
    bad((e) => (e.graficos.gancho.zona.abajoPx = 1100), /banda de los subtítulos/);
    bad((e) => (e.graficos.cifra.zona.arribaPx = 100), /zona segura de arriba/);
    bad((e) => (e.graficos.cifra.zona.abajoPx = 1600), /zona segura de abajo/);
  });
  it("caraLibre se acepta cuando se pone, y no puede dejar sin lugar a los gráficos", () => {
    const e = clone();
    e.graficos = structuredClone(GRAFICOS_DEFECTO);
    e.graficos.caraLibre = { arribaPx: 700, abajoPx: 1000 };
    expect(parseEstilo(e).graficos.caraLibre).toEqual({ arribaPx: 700, abajoPx: 1000 });
    bad((x) => (x.graficos.caraLibre = { arribaPx: 100, abajoPx: 900 }), /cara/);
  });
  it("rechaza rebote, rangos al revés, colores mal escritos, salidas que no existen y claves desconocidas", () => {
    bad((e) => (e.graficos.entrada.curva = [0.2, 1.4, 0.2, 1]), /rebotar/);
    bad((e) => (e.graficos.gancho.pesadaPx = { min: 200, max: 100 }));
    bad((e) => (e.graficos.gancho.opciones = { min: 4, max: 2 }));
    bad((e) => (e.graficos.acento.principal = "#FFF"));
    bad((e) => (e.graficos.salida.tipo = "cortina"));
    bad((e) => (e.graficos.extra = 1));
  });
  it("las dos letras del cliente vienen con su licencia y se encuentran", async () => {
    for (const f of ["Montserrat[wght].ttf", "EBGaramond-Italic[wght].ttf", "OFL-Montserrat.txt", "OFL-EBGaramond.txt"]) {
      expect(existsSync(join("brand/recursos/fuentes", f)), f).toBe(true);
    }
    for (const f of ["OFL-Montserrat.txt", "OFL-EBGaramond.txt"]) expect(readFileSync(join("brand/recursos/fuentes", f), "utf8")).toContain("SIL OPEN FONT LICENSE");
    const roots = ["brand/recursos/fuentes", "assets/fonts"];
    const g = GRAFICOS_DEFECTO;
    for (const archivo of [g.gancho.pesada.archivo, g.gancho.chica.archivo, g.cifra.pesada.archivo]) {
      expect(await resolveFontFile({ archivo, roots })).toContain(archivo);
    }
    const fonts = await listFonts(roots);
    expect(fonts.find((f) => f.archivo === "Montserrat[wght].ttf")?.peso).toBeNull();
    expect(fonts.find((f) => f.archivo === "EBGaramond-Italic[wght].ttf")?.cursiva).toBe(true);
  });
});

describe("loadEstilo", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "estilo-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("sin archivo usa el estilo por defecto", async () => {
    const r = await loadEstilo(join(dir, "no-existe.json"));
    expect(r.origen).toBe("defecto");
    expect(r.estilo).toEqual(DEFAULT_ESTILO);
  });
  it("archivo válido", async () => {
    const p = join(dir, "e.json");
    await writeFile(p, JSON.stringify(DEFAULT_ESTILO));
    expect((await loadEstilo(p)).origen).toBe("archivo");
  });
  it("JSON roto", async () => {
    const p = join(dir, "e.json");
    await writeFile(p, "{ no es json");
    await expect(loadEstilo(p)).rejects.toThrow(/JSON válido/);
  });
  it("un estilo roto o inválido nombra su propio archivo, no brand/estilo-video.json", async () => {
    const p = join(dir, "calma.json");
    await writeFile(p, "{ no es json");
    const roto = await loadEstilo(p).catch((e: Error) => e.message);
    expect(roto).toContain(p);
    expect(roto).not.toContain("estilo-video.json");
    const e = clone();
    e.subtitulos.color = "rojo";
    await writeFile(p, JSON.stringify(e));
    const invalido = await loadEstilo(p).catch((err: Error) => err.message);
    expect(invalido).toContain(`${p} no es válido`);
    expect(invalido).not.toContain("estilo-video.json");
  });
  it("estilo inválido nombra el campo", async () => {
    const p = join(dir, "e.json");
    const e = clone();
    e.subtitulos.color = "rojo";
    await writeFile(p, JSON.stringify(e));
    await expect(loadEstilo(p)).rejects.toThrow(/no es válido.*subtitulos\.color/s);
  });
  it("la huella ignora las otras secciones pero no los subtítulos", async () => {
    const write = async (name: string, o: unknown) => {
      const p = join(dir, name);
      await writeFile(p, JSON.stringify(o));
      return (await loadEstilo(p)).huella;
    };
    const base = await write("a.json", { ...DEFAULT_ESTILO, paleta: { a: 1 } });
    expect(await write("b.json", { ...DEFAULT_ESTILO, paleta: { a: 2 } })).toBe(base);
    const c = clone();
    c.subtitulos.color = "#FFEE00";
    expect(await write("c.json", c)).not.toBe(base);
  });
});

describe("resolveFontFile", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "fuentes-"));
    await mkdir(join(dir, "a"));
    await mkdir(join(dir, "b"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("busca en la primera carpeta y luego en la segunda", async () => {
    await writeFile(join(dir, "a", "X.ttf"), "x");
    await writeFile(join(dir, "b", "X.ttf"), "y");
    await writeFile(join(dir, "b", "Y.ttf"), "y");
    const roots = [join(dir, "a"), join(dir, "b")];
    expect(await resolveFontFile({ archivo: "X.ttf", roots })).toBe(join(dir, "a", "X.ttf"));
    expect(await resolveFontFile({ archivo: "Y.ttf", roots })).toBe(join(dir, "b", "Y.ttf"));
  });
  it("si no está, lo dice", async () => {
    await expect(resolveFontFile({ archivo: "Z.ttf", roots: [join(dir, "a")] })).rejects.toThrow(/No encuentro la letra «Z\.ttf»/);
  });
  it("no acepta rutas", async () => {
    for (const archivo of ["../x.ttf", "a/x.ttf", "a\\x.ttf"]) {
      await expect(resolveFontFile({ archivo, roots: [dir] })).rejects.toThrow(/rutas/);
    }
  });
});

describe("sonido del estilo", () => {
  const leerArchivo = () => JSON.parse(readFileSync("brand/estilo-video.json", "utf8"));
  const conSonido = () => {
    const e = clone();
    e.sonido = structuredClone(SONIDO_DEFECTO);
    return e;
  };
  const bad = (patch: (s: Record<string, any>) => void, re?: RegExp) => {
    const e = conSonido();
    patch(e.sonido);
    if (re) expect(() => parseEstilo(e)).toThrow(re);
    else expect(() => parseEstilo(e)).toThrow();
  };

  it("el archivo del primer cliente trae su sección sonido y vale lo de por defecto", () => {
    const raw = leerArchivo();
    expect(raw.sonido).toBeDefined();
    expect(parseEstilo(raw).sonido).toEqual(SONIDO_DEFECTO);
    expect(DEFAULT_ESTILO.sonido).toEqual(SONIDO_DEFECTO);
  });
  it("un archivo sin sonido toma los valores por defecto", () => {
    const e = clone();
    delete e.sonido;
    expect(parseEstilo(e).sonido).toEqual(SONIDO_DEFECTO);
  });
  it("los valores por defecto son los del plan", () => {
    expect(SONIDO_DEFECTO).toEqual({
      efectos: {
        nivelDb: 22,
        adelantoMs: 30,
        separacionMinS: 0.7,
        cortes: { modo: "grandes", quitadoMinS: 1.0 },
        gancho: true,
        cifra: true,
        whoosh: { duracionS: 0.55, graveHz: 250, agudoHz: 5000, semilla: 11 },
        golpe: { duracionS: 0.4, semilla: 12 },
      },
      musica: { modo: "auto", carpeta: "brand/recursos/musica", bpm: 122, nivelDb: 12, duckDb: 7, ataqueMs: 30, liberacionMs: 350, mantenerMs: 250, semilla: 21 },
      master: { lufs: -14, picoMaxDb: -1.5, margenPicoDb: 0.5, toleranciaLu: 0.5, gananciaMaxDb: 20 },
    });
  });
  it("las huellas de subtítulos y gráficos no se mueven con la sección sonido", () => {
    const parsed = parseEstilo(leerArchivo());
    expect(huellaOf(parsed)).toBe(HUELLA_PRIMER_CLIENTE);
    const sin = leerArchivo();
    delete sin.sonido;
    expect(huellaGraficos(parseEstilo(sin))).toBe(huellaGraficos(parsed));
    const otro = conSonido();
    otro.sonido.musica.bpm = 130;
    expect(huellaGraficos(parseEstilo(otro))).toBe(huellaGraficos(parsed));
    expect(huellaOf(parseEstilo(otro))).toBe(HUELLA_PRIMER_CLIENTE);
  });
  it("huellaSonido es estable, cambia con el tempo y no con el color de los subtítulos", () => {
    const base = huellaSonido(DEFAULT_ESTILO);
    expect(huellaSonido(parseEstilo(conSonido()))).toBe(base);
    const bpm = conSonido();
    bpm.sonido.musica.bpm = 130;
    expect(huellaSonido(parseEstilo(bpm))).not.toBe(base);
    const color = conSonido();
    color.subtitulos.color = "#FFEE00";
    expect(huellaSonido(parseEstilo(color))).toBe(base);
  });
  it("rechaza números fuera de lo seguro, con mensajes claros", () => {
    bad((s) => (s.efectos.nivelDb = 30), /sonido\.efectos\.nivelDb/);
    bad((s) => (s.efectos.adelantoMs = 10), /sonido\.efectos\.adelantoMs/);
    bad((s) => (s.efectos.adelantoMs = 60), /sonido\.efectos\.adelantoMs/);
    bad((s) => (s.musica.bpm = 80), /lenta \(mínimo 100 BPM\)/);
    bad((s) => (s.musica.nivelDb = 3), /sonido\.musica\.nivelDb/);
    bad((s) => (s.musica.duckDb = 15), /sonido\.musica\.duckDb/);
    bad((s) => (s.master.lufs = -9), /sonido\.master\.lufs/);
    bad((s) => (s.master.picoMaxDb = -0.5), /el pico real no puede pasar de −1 dB/);
    bad((s) => (s.master.gananciaMaxDb = 40), /sonido\.master\.gananciaMaxDb/);
    bad((s) => (s.efectos.cortes.modo = "siempre"), /sonido\.efectos\.cortes\.modo/);
    bad((s) => (s.extra = 1), /sonido/);
    bad((s) => (s.efectos.separacionMinS = 0.4), /dos efectos no pueden sonar a la vez: la separación mínima tiene que ser de al menos 0\.55 s/);
    bad((s) => (s.efectos.whoosh.graveHz = 6000), /sonido\.efectos\.whoosh\.graveHz/);
  });
});

describe("recorte del estilo", () => {
  /** Fingerprints of the shared base before the `recorte` section existed: they must never move. */
  const HUELLA_GRAFICOS_BASE = "7b5294e325c44ae4b689b97acdff9e8ec33394ff6a580d014e8defbc298dc34f";
  const HUELLA_SONIDO_BASE = "8bce3e8e499c69a81219848ec95b09ad957c697fc19132fc32e3c7060bf83530";
  const leerArchivo = () => JSON.parse(readFileSync("brand/estilo-video.json", "utf8"));
  const bad = (patch: (r: Record<string, any>) => void, re?: RegExp) => {
    const e = clone();
    e.recorte = structuredClone(RECORTE_DEFECTO);
    patch(e.recorte);
    if (re) expect(() => parseEstilo(e)).toThrow(re);
    else expect(() => parseEstilo(e)).toThrow();
  };

  it("el archivo compartido trae el recorte apagado", () => {
    const raw = leerArchivo();
    expect(raw.recorte).toBeDefined();
    expect(parseEstilo(raw).recorte.activo).toBe(false);
    expect(parseEstilo(raw).recorte).toEqual(RECORTE_DEFECTO);
  });
  it("los valores por defecto son los del plan", () => {
    expect(RECORTE_DEFECTO).toEqual({ activo: false, motor: "auto", calidad: "equilibrada", suavizadoCuadros: 3, bordeSuavePx: 2, erosionPx: 1, visibleMinimo: 0.35 });
    expect(DEFAULT_ESTILO.recorte).toEqual(RECORTE_DEFECTO);
  });
  it("un archivo sin recorte toma el de por defecto, y sin palabraDetras también", () => {
    const e = leerArchivo();
    delete e.recorte;
    delete e.graficos.palabraDetras;
    const p = parseEstilo(e);
    expect(p.recorte).toEqual(RECORTE_DEFECTO);
    expect(p.graficos.palabraDetras).toEqual(PALABRA_DETRAS_DEFECTO);
  });
  it("las otras huellas no se mueven con la sección recorte ni con palabraDetras por defecto", () => {
    const parsed = parseEstilo(leerArchivo());
    const sin = leerArchivo();
    delete sin.recorte;
    const otro = leerArchivo();
    otro.recorte = { ...RECORTE_DEFECTO, activo: true, calidad: "precisa" };
    for (const e of [parsed, parseEstilo(sin), parseEstilo(otro), DEFAULT_ESTILO]) {
      expect(huellaOf(e)).toBe(HUELLA_PRIMER_CLIENTE);
      expect(huellaGraficos(e)).toBe(HUELLA_GRAFICOS_BASE);
      expect(huellaSonido(e)).toBe(HUELLA_SONIDO_BASE);
    }
    const explicito = leerArchivo();
    explicito.graficos.palabraDetras = structuredClone(PALABRA_DETRAS_DEFECTO);
    expect(huellaGraficos(parseEstilo(explicito))).toBe(HUELLA_GRAFICOS_BASE);
    const cambiado = leerArchivo();
    cambiado.graficos.palabraDetras = { ...PALABRA_DETRAS_DEFECTO, pxMax: 300 };
    expect(huellaGraficos(parseEstilo(cambiado))).not.toBe(HUELLA_GRAFICOS_BASE);
  });
  it("huellaRecorte cambia con la calidad y no con el color de los subtítulos", () => {
    const base = huellaRecorte(DEFAULT_ESTILO);
    const calidad = clone();
    calidad.recorte = { ...RECORTE_DEFECTO, calidad: "precisa" };
    expect(huellaRecorte(parseEstilo(calidad))).not.toBe(base);
    const color = clone();
    color.subtitulos.color = "#FFEE00";
    expect(huellaRecorte(parseEstilo(color))).toBe(base);
  });
  it("huellaRecorte solo mira lo que cambia el mate", () => {
    const base = huellaRecorte(DEFAULT_ESTILO);
    const con = (r: Partial<typeof RECORTE_DEFECTO>) => {
      const e = clone();
      e.recorte = { ...RECORTE_DEFECTO, ...r };
      return huellaRecorte(parseEstilo(e));
    };
    // What decides how big the behind word may be hidden, or whether the pass runs at all, does not change the matte.
    expect(con({ visibleMinimo: 0.5 })).toBe(base);
    expect(con({ activo: true })).toBe(base);
    // Everything that does change it, does change the fingerprint.
    for (const r of [{ motor: "onnx" }, { calidad: "rapida" }, { suavizadoCuadros: 5 }, { bordeSuavePx: 3 }, { erosionPx: 2 }] as const) expect(con(r)).not.toBe(base);
  });
  it("rechaza valores fuera de lo permitido, con mensajes claros", () => {
    bad((r) => (r.suavizadoCuadros = 2), /el suavizado tiene que ser un número impar de cuadros/);
    bad((r) => (r.suavizadoCuadros = 9), /recorte\.suavizadoCuadros/);
    bad((r) => (r.calidad = "ultra"), /recorte\.calidad/);
    bad((r) => (r.motor = "rvm"), /recorte\.motor/);
    bad((r) => (r.extra = 1), /recorte/);
    bad((r) => (r.visibleMinimo = 0.05), /recorte\.visibleMinimo/);
    bad((r) => (r.erosionPx = 5), /recorte\.erosionPx/);
  });
  it("la zona de la palabra de detrás respeta las zonas seguras cuando el estilo usa recorte", () => {
    const e = clone();
    e.graficos.palabraDetras = { ...PALABRA_DETRAS_DEFECTO, zona: { arribaPx: 1000, abajoPx: 1200 } };
    expect(() => parseEstilo(e)).not.toThrow();
    e.recorte = { ...RECORTE_DEFECTO, activo: true };
    expect(() => parseEstilo(e)).toThrow(/banda de los subtítulos/);
  });
});

describe("carrusel del estilo", () => {
  const leerArchivo = () => JSON.parse(readFileSync("brand/estilo-video.json", "utf8"));
  const con = (patch: (c: Record<string, any>, e: Record<string, any>) => void) => {
    const e = clone();
    e.carrusel = structuredClone(CARRUSEL_DEFECTO);
    patch(e.carrusel, e);
    return e;
  };
  const bad = (patch: (c: Record<string, any>) => void, re: RegExp) => expect(() => parseEstilo(con(patch))).toThrow(re);

  it("el archivo compartido trae su sección carrusel y vale lo de por defecto", () => {
    const raw = leerArchivo();
    expect(raw.carrusel).toBeDefined();
    expect(parseEstilo(raw).carrusel).toEqual(CARRUSEL_DEFECTO);
    expect(DEFAULT_ESTILO.carrusel).toEqual(CARRUSEL_DEFECTO);
  });
  it("un archivo sin carrusel toma el de por defecto", () => {
    const e = leerArchivo();
    delete e.carrusel;
    expect(parseEstilo(e).carrusel).toEqual(CARRUSEL_DEFECTO);
  });
  it("los valores por defecto son los del plan", () => {
    expect(CARRUSEL_DEFECTO).toEqual({
      duracionS: 4,
      entrada: { inicioS: 0.15, escalonS: 0.14 },
      salidaS: 0.3,
      zonas: { chip: { arribaPx: 140, abajoPx: 200 }, titulo: { arribaPx: 240, abajoPx: 760 }, cuerpo: { arribaPx: 800, abajoPx: 1180 }, pie: { arribaPx: 1230, abajoPx: 1290 } },
      tituloPx: { min: 84, max: 150 },
      cuerpoPx: 44,
      itemPx: 52,
      chipPx: 30,
      piePx: 28,
      acento: "estilo",
      sonido: { modo: "ninguno", efectosDb: 3, toleranciaLu: 0.5 },
    });
  });
  it("las otras huellas no se mueven con la sección carrusel", () => {
    const parsed = parseEstilo(leerArchivo());
    expect(huellaOf(parsed)).toBe(HUELLA_PRIMER_CLIENTE);
    const sin = leerArchivo();
    delete sin.carrusel;
    const otro = leerArchivo();
    otro.carrusel.duracionS = 6;
    for (const e of [parseEstilo(sin), parseEstilo(otro)]) {
      expect(huellaOf(e)).toBe(HUELLA_PRIMER_CLIENTE);
      expect(huellaGraficos(e)).toBe(huellaGraficos(parsed));
      expect(huellaSonido(e)).toBe(huellaSonido(parsed));
    }
  });
  it("huellaCarrusel mira lo que dibuja una lámina y nada más", () => {
    const base = huellaCarrusel(parseEstilo(con(() => {})));
    expect(huellaCarrusel(parseEstilo(con(() => {})))).toBe(base);
    expect(huellaCarrusel(parseEstilo(con((c) => (c.duracionS = 5))))).not.toBe(base);
    expect(huellaCarrusel(parseEstilo(con((_c, e) => (e.graficos.acento.principal = "#00FF00"))))).not.toBe(base);
    expect(huellaCarrusel(parseEstilo(con((_c, e) => (e.subtitulos.tipografia.familia = "Otra"))))).not.toBe(base);
    expect(huellaCarrusel(parseEstilo(con((_c, e) => (e.recorte = { ...RECORTE_DEFECTO, activo: true }))))).toBe(base);
    // The music only matters when the slides carry sound.
    const bpm = (modo: string) => (c: Record<string, any>, e: Record<string, any>) => {
      c.sonido.modo = modo;
      e.sonido = structuredClone(SONIDO_DEFECTO);
      e.sonido.musica.bpm = 140;
    };
    expect(huellaCarrusel(parseEstilo(con(bpm("ninguno"))))).toBe(base);
    const completo = huellaCarrusel(parseEstilo(con((c) => (c.sonido.modo = "completo"))));
    expect(huellaCarrusel(parseEstilo(con(bpm("completo"))))).not.toBe(completo);
  });
  it("rechaza valores fuera de lo permitido, con mensajes claros", () => {
    bad((c) => (c.duracionS = 1), /carrusel\.duracionS/);
    bad((c) => (c.tituloPx = { min: 150, max: 100 }), /el tamaño mínimo del título no puede ser mayor que el máximo/);
    bad((c) => (c.zonas.titulo.abajoPx = 900), /la zona del título se pisa con la del cuerpo/);
    bad((c) => (c.zonas.pie.abajoPx = 1340), /el pie no puede pasar de 1290 px/);
    bad((c) => (c.acento = "azul"), /carrusel\.acento/);
    bad((c) => (c.sonido.modo = "musica"), /carrusel\.sonido\.modo/);
    bad((c) => (c.sonido.efectosDb = 12), /carrusel\.sonido\.efectosDb/);
    bad((c) => (c.extra = 1), /carrusel/);
    bad((c) => {
      // With the plan's formula 2.5 s and a 0.8 s exit still fit the default entrance; a slow entrance does not.
      c.duracionS = 2.5;
      c.salidaS = 0.8;
      c.entrada = { inicioS: 0.6, escalonS: 0.4 };
    }, /la entrada y la salida no caben en la duración de la lámina/);
  });
});

describe("apoyo del estilo", () => {
  const leerArchivo = () => JSON.parse(readFileSync("brand/estilo-video.json", "utf8"));
  it("los valores por defecto son los del plan y un archivo sin la sección los toma", () => {
    expect(APOYO_DEFECTO).toEqual({ activo: true, coberturaPct: { min: 35, max: 60 }, escala: 1.25, velocidadMax: 1.5 });
    const e = leerArchivo();
    delete e.apoyo;
    expect(parseEstilo(e).apoyo).toEqual(APOYO_DEFECTO);
    expect(DEFAULT_ESTILO.apoyo).toEqual(APOYO_DEFECTO);
  });
  it("rechaza una cobertura al revés, una escala menor que 1 y campos desconocidos", () => {
    const con = (apoyo: unknown) => {
      const e = leerArchivo();
      e.apoyo = apoyo;
      return () => parseEstilo(e);
    };
    expect(con({ ...APOYO_DEFECTO, coberturaPct: { min: 70, max: 40 } })).toThrow(/mínimo/);
    expect(con({ ...APOYO_DEFECTO, escala: 0.9 })).toThrow(/apoyo\.escala/);
    expect(con({ ...APOYO_DEFECTO, rarito: 1 })).toThrow();
  });
  it("la huella del apoyo cambia con sus números y las demás huellas no se mueven", () => {
    const otro = structuredClone(DEFAULT_ESTILO);
    otro.apoyo.escala = 1.4;
    expect(huellaApoyo(otro)).not.toBe(huellaApoyo(DEFAULT_ESTILO));
    expect(huellaOf(otro)).toBe(huellaOf(DEFAULT_ESTILO));
    expect(huellaGraficos(otro)).toBe(huellaGraficos(DEFAULT_ESTILO));
    expect(huellaSonido(otro)).toBe(huellaSonido(DEFAULT_ESTILO));
  });
});
