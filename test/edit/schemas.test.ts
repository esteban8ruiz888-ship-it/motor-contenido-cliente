import { describe, expect, it } from "vitest";
import { CutPlanSchema, CutProposalSchema, EditStateSchema, WordsFileSchema } from "../../src/edit/schemas.ts";

const words = (over: Record<string, unknown>[] = []) => ({
  version: 1,
  linea: "original",
  duracionS: 5,
  idioma: "es",
  palabras: [
    { i: 0, texto: "hola", inicio: 0.2, fin: 0.6, ...over[0] },
    { i: 1, texto: "mundo", inicio: 0.7, fin: 1.2, ...over[1] },
  ],
});
const removal = { desde: 1, hasta: 1, tipo: "toma-repetida", motivo: "repite" };
const pass = (n: number, nombre: string) => ({ numero: n, nombre, estado: "pendiente", actualizado: null, huellaPlan: null, archivos: [], avisos: [] });
const NEW_STATE = {
  version: 1,
  scriptId: "s1",
  toma: { archivo: "toma.mp4", duracionS: 10, ancho: 1080, alto: 1920, tieneAudio: true },
  creado: "2026-12-06T10:00:00.000Z",
  actualizado: "2026-12-06T10:00:00.000Z",
  pasadas: [pass(1, "cortar"), pass(2, "recortar"), pass(3, "subtitulos"), pass(4, "graficos"), pass(5, "sonido")],
};

describe("WordsFileSchema", () => {
  it("acepta un archivo original válido", () => expect(WordsFileSchema.safeParse(words()).success).toBe(true));
  it("rechaza índices, tiempos y orden inválidos", () => {
    expect(WordsFileSchema.safeParse(words([{}, { i: 5 }])).success).toBe(false);
    expect(WordsFileSchema.safeParse(words([{ fin: 0.1 }])).success).toBe(false);
    expect(WordsFileSchema.safeParse(words([{ inicio: 2, fin: 2.2 }, { inicio: 0.7 }])).success).toBe(false);
  });
  it("en línea cortado exige origen", () => {
    expect(WordsFileSchema.safeParse({ ...words(), linea: "cortado" }).success).toBe(false);
    const origen = { i: 0, inicio: 0.2, fin: 0.6 };
    expect(WordsFileSchema.safeParse({ ...words([{ origen }, { origen }]), linea: "cortado" }).success).toBe(true);
  });
});

describe("CutPlanSchema y CutProposalSchema", () => {
  const plan = { version: 1, toma: { archivo: "t.mp4", duracionS: 10 }, pausas: [], quitar: [] };
  it("acepta quitar y pausas vacíos", () => expect(CutPlanSchema.safeParse(plan).success).toBe(true));
  it("un plan sin silencios (de antes) los trae vacíos; con silencios manuales los conserva", () => {
    expect(CutPlanSchema.parse(plan).silencios).toEqual([]);
    expect(CutPlanSchema.parse({ ...plan, silencios: [{ inicio: 1, fin: 2 }] }).silencios).toEqual([{ inicio: 1, fin: 2 }]);
  });
  it("rechaza rangos al revés y tipos desconocidos", () => {
    expect(CutPlanSchema.safeParse({ ...plan, quitar: [{ ...removal, desde: 4, hasta: 2 }] }).success).toBe(false);
    expect(CutPlanSchema.safeParse({ ...plan, quitar: [{ ...removal, tipo: "otro" }] }).success).toBe(false);
  });
  it("la propuesta admite máximo 40 y exige motivo", () => {
    expect(CutProposalSchema.safeParse({ quitar: Array.from({ length: 41 }, () => removal) }).success).toBe(false);
    expect(CutProposalSchema.safeParse({ quitar: [{ ...removal, motivo: "" }] }).success).toBe(false);
  });
});

describe("WordsFileSchema: método de tiempos", () => {
  it("acepta metodo, con o sin él, y rechaza uno desconocido", () => {
    expect(WordsFileSchema.safeParse({ ...words(), metodo: "dtw+energia" }).success).toBe(true);
    expect(WordsFileSchema.safeParse({ ...words(), metodo: "proporcional+energia" }).success).toBe(true);
    expect(WordsFileSchema.safeParse(words()).success).toBe(true);
    expect(WordsFileSchema.safeParse({ ...words(), metodo: "otro" }).success).toBe(false);
  });
  it("conserva metodo al leer", () => {
    expect(WordsFileSchema.parse({ ...words(), metodo: "dtw+energia" }).metodo).toBe("dtw+energia");
  });
});

describe("EditStateSchema", () => {
  it("acepta una pasada omitida", () => {
    const pasadas = NEW_STATE.pasadas.map((p) => (p.numero === 2 ? { ...p, estado: "omitida" } : p));
    expect(EditStateSchema.safeParse({ ...NEW_STATE, pasadas }).success).toBe(true);
  });
  it("acepta el estado de cinco pasadas", () => expect(EditStateSchema.safeParse(NEW_STATE).success).toBe(true));
  it("rechaza 4 pasadas o desordenadas", () => {
    expect(EditStateSchema.safeParse({ ...NEW_STATE, pasadas: NEW_STATE.pasadas.slice(0, 4) }).success).toBe(false);
    const swapped = [NEW_STATE.pasadas[1], NEW_STATE.pasadas[0], ...NEW_STATE.pasadas.slice(2)];
    expect(EditStateSchema.safeParse({ ...NEW_STATE, pasadas: swapped }).success).toBe(false);
  });
});
