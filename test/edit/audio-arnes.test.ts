import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encodeWav16, encodeWav16Channels } from "../../src/edit/audio.ts";
import { ArnesFalloError, alinear, correrArnes, eco, parecidoConVoz, residuo, soloEfectos, vacios } from "../../src/edit/audio-arnes.ts";
import { SAMPLE_RATE, toPcm16 } from "../../src/edit/sound-dsp.ts";

const SR = SAMPLE_RATE;
const lcg = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;

/** Speech-like: coloured noise carrier under syllable envelopes (0.2 s on, 0.12 s off, a 0.3 s breath every 8th). */
function habla(seconds: number, seed = 7): Float32Array {
  const n = Math.round(seconds * SR);
  const rnd = lcg(seed);
  const x = new Float32Array(n);
  let lp = 0;
  const env = (t: number) => {
    let c = 0;
    let k = 0;
    while (c + 0.2 <= t) {
      c += 0.2 + (k % 8 === 7 ? 0.3 : 0.12);
      k++;
    }
    const d = t - c;
    return d < 0.2 ? Math.max(0, Math.sin((Math.PI * d) / 0.2)) ** 0.5 : 0;
  };
  for (let i = 0; i < n; i++) {
    lp = 0.6 * lp + 0.4 * rnd();
    x[i] = 0.5 * lp * env(i / SR);
  }
  return x;
}
const suma = (...xs: Float32Array[]) => {
  const y = new Float32Array(Math.max(...xs.map((x) => x.length)));
  for (const x of xs) for (let i = 0; i < x.length; i++) y[i]! += x[i]!;
  return y;
};
const copia = (x: Float32Array, desdeS: number, db: number) => {
  const y = new Float32Array(x.length);
  const d = Math.round(desdeS * SR);
  const g = 10 ** (db / 20);
  for (let i = d; i < x.length; i++) y[i] = g * x[i - d]!;
  return y;
};
const escala = (x: Float32Array, g: number) => x.map((v) => v * g);
const ruido = (n: number, amp: number, seed = 3) => {
  const r = lcg(seed);
  return Float32Array.from({ length: n }, () => amp * r());
};
const evento = (inicioS: number) => ({ t: inicioS + 0.1, sonido: "whoosh" as const, inicioS, duracionS: 0.3, gananciaDb: -20 });
const rafagas = (n: number, evs: { inicioS: number; duracionS: number }[]) => {
  const y = new Float32Array(n);
  evs.forEach((e, k) => {
    const r = ruido(Math.round(e.duracionS * SR), 0.05, 20 + k);
    y.set(r, Math.round(e.inicioS * SR));
  });
  return y;
};
const musica = (n: number, amp = 0.03) => Float32Array.from({ length: n }, (_, i) => amp * (Math.sin((2 * Math.PI * 220 * i) / SR) + Math.sin((2 * Math.PI * 330 * i) / SR) + Math.sin((2 * Math.PI * 440 * i) / SR)));

const VOZ = habla(25);
const EVS = [evento(3.0), evento(9.0), evento(15.0)];
const nombre = (r: { chequeos: { nombre: string; ok: boolean; detalle: string }[] }, n: string) => r.chequeos.find((c) => c.nombre === n)!;

describe("residuo", () => {
  it("encuentra la ganancia por mínimos cuadrados y deja solo lo que no es voz", () => {
    const ruidoAjeno = ruido(VOZ.length, 0.01);
    const mezcla = suma(escala(VOZ, 0.6), ruidoAjeno);
    const { ganancia, residuo: r } = residuo(mezcla, VOZ);
    expect(ganancia).toBeCloseTo(0.6, 2);
    let e = 0;
    for (let i = 0; i < r.length; i++) e += (r[i]! - ruidoAjeno[i]!) ** 2;
    expect(Math.sqrt(e / r.length)).toBeLessThan(0.001);
  });
});

describe("controles positivos (cada detector tiene que fallar cuando debe)", () => {
  it("voz + copia a 120 ms y −20 dB → eco falla y da el retardo", () => {
    const mezcla = suma(VOZ, copia(VOZ, 0.12, -20));
    const c = eco(mezcla);
    expect(c.ok).toBe(false);
    expect(c.detalle).toMatch(/12\d ms|11\d ms/);
    expect(soloEfectos(residuo(mezcla, VOZ).residuo, []).ok).toBe(false);
  });

  it("voz sola → eco pasa", () => {
    expect(eco(VOZ).ok).toBe(true);
  });

  it("una voz grabada en un cuarto con rebote propio no falla si la mezcla no le agregó eco (la voz de origen ya lo trae)", () => {
    const cuarto = suma(VOZ, copia(VOZ, 0.028, -18));
    expect(eco(cuarto).ok).toBe(false);
    expect(eco(cuarto, cuarto).ok).toBe(true);
  });

  it("pero si la mezcla suma un eco encima del rebote de la voz, sigue fallando", () => {
    const cuarto = suma(VOZ, copia(VOZ, 0.028, -18));
    const mezcla = suma(cuarto, copia(VOZ, 0.12, -16));
    expect(eco(mezcla, cuarto).ok).toBe(false);
  });

  it("voz + 12 copias de toda la voz desde distintos segundos a −22 dB (el bug real) → parecidoConVoz falla", () => {
    const starts = [1.1, 2.3, 3.7, 5.2, 6.9, 8.4, 10.1, 12.6, 14.3, 16.8, 19.0, 21.7];
    const mezcla = suma(VOZ, ...starts.map((s) => copia(VOZ, s, -22)));
    const { residuo: r } = residuo(mezcla, VOZ);
    const c = parecidoConVoz(r, VOZ);
    expect(c.ok).toBe(false);
    expect(c.nombre).toBe("parecido con la voz");
  });

  it("voz + copia a 300 ms y −16 dB → parecidoConVoz y eco fallan", () => {
    const mezcla = suma(VOZ, copia(VOZ, 0.3, -16));
    expect(parecidoConVoz(residuo(mezcla, VOZ).residuo, VOZ).ok).toBe(false);
    expect(eco(mezcla).ok).toBe(false);
  });

  it("voz limpia con la ganancia variando ±2 dB despacio (limitador o loudnorm dinámico) → residuo, soloEfectos y parecidoConVoz pasan", () => {
    const g = (i: number) => 10 ** ((2 * Math.sin((2 * Math.PI * i) / (SR * 3.7))) / 20) * 0.7;
    const mezcla = VOZ.map((v, i) => v * g(i));
    const { residuo: r } = residuo(mezcla, VOZ);
    expect(soloEfectos(r, []).ok).toBe(true);
    expect(parecidoConVoz(r, VOZ).ok).toBe(true);
  });

  it("la misma voz con la ganancia variable pero con un eco a 120 ms y −20 dB sigue fallando", () => {
    const g = (i: number) => 10 ** ((2 * Math.sin((2 * Math.PI * i) / (SR * 3.7))) / 20) * 0.7;
    const mezcla = suma(VOZ, copia(VOZ, 0.12, -20)).map((v, i) => v * g(i));
    expect(eco(mezcla).ok).toBe(false);
    expect(soloEfectos(residuo(mezcla, VOZ).residuo, []).ok).toBe(false);
  });

  it("voz + ráfagas de ruido solo dentro de las ventanas de los efectos → todo pasa", () => {
    const mezcla = suma(escala(VOZ, 0.8), rafagas(VOZ.length, EVS));
    const { residuo: r } = residuo(mezcla, VOZ);
    expect(soloEfectos(r, EVS).ok).toBe(true);
    expect(parecidoConVoz(r, VOZ).ok).toBe(true);
    expect(eco(mezcla).ok).toBe(true);
  });

  it("ruido fuera de las ventanas de los efectos → soloEfectos falla y dice en qué segundo", () => {
    const mezcla = suma(VOZ, rafagas(VOZ.length, [{ inicioS: 12.0, duracionS: 0.3 }]));
    const c = soloEfectos(residuo(mezcla, VOZ).residuo, EVS);
    expect(c.ok).toBe(false);
    expect(c.segundo).toBeGreaterThan(11.8);
    expect(c.segundo).toBeLessThan(12.4);
  });

  it("voz con un tramo muerto de 0,7 s → vacios falla en su segundo; la voz normal pasa", () => {
    expect(vacios(VOZ).ok).toBe(true);
    // the closing card's tail is silence on purpose: with the tail declared it passes, without it the same audio fails
    const conCola = new Float32Array(VOZ.length + 2.5 * 48000);
    conCola.set(VOZ);
    expect(vacios(conCola).ok).toBe(false);
    expect(vacios(conCola, 2.5).ok).toBe(true);
    const v = VOZ.slice();
    v.fill(0, Math.round(10 * SR), Math.round(10.7 * SR));
    const c = vacios(v);
    expect(c.ok).toBe(false);
    expect(c.segundo).toBeGreaterThan(9.8);
    expect(c.segundo).toBeLessThan(10.3);
  });
});

describe("correrArnes", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "arnes-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  async function wavs(mezcla: Float32Array, voz: Float32Array = VOZ, estereo = true) {
    const mezclaWav = join(dir, "mezcla.wav");
    const vozWav = join(dir, "voz.wav");
    const m = toPcm16(mezcla);
    await writeFile(mezclaWav, estereo ? encodeWav16Channels([m, m], SR) : encodeWav16(m, SR));
    await writeFile(vozWav, encodeWav16(toPcm16(voz), SR));
    return { mezclaWav, vozWav };
  }

  it("mezcla limpia (voz a otro volumen, estéreo, con efectos) → ok con todos los chequeos", async () => {
    const mezcla = suma(escala(VOZ, 0.7), rafagas(VOZ.length, EVS));
    const r = await correrArnes({ ...(await wavs(mezcla)), eventos: EVS, conMusica: false });
    expect(r.ok).toBe(true);
    expect(r.chequeos.map((c) => c.nombre)).toEqual(["autoprueba del detector", "solo efectos", "parecido con la voz", "eco", "vacíos"]);
    expect(r.chequeos.every((c) => c.ok)).toBe(true);
  });

  it("la voz con eco falla y el resultado lo dice con el nombre del chequeo", async () => {
    const mezcla = suma(VOZ, copia(VOZ, 0.12, -20));
    const r = await correrArnes({ ...(await wavs(mezcla)), eventos: [], conMusica: false });
    expect(r.ok).toBe(false);
    expect(nombre(r, "eco").ok).toBe(false);
  });

  it("con la ganancia del máster variable no se salta solo efectos: se ajusta la ganancia por bloques y pasa", async () => {
    const g = (i: number) => 10 ** ((2 * Math.sin((2 * Math.PI * i) / (SR * 3.7))) / 20) * 0.7;
    const mezcla = suma(VOZ, rafagas(VOZ.length, EVS)).map((v, i) => v * g(i));
    const r = await correrArnes({ ...(await wavs(mezcla)), eventos: EVS, conMusica: false });
    expect(r.ok).toBe(true);
    expect(nombre(r, "solo efectos").detalle).not.toMatch(/se salta/);
  });

  it("con la ganancia variable, el ruido fuera de los efectos igual se detecta", async () => {
    const g = (i: number) => 10 ** ((2 * Math.sin((2 * Math.PI * i) / (SR * 3.7))) / 20) * 0.7;
    const mezcla = suma(VOZ, rafagas(VOZ.length, [{ inicioS: 12.0, duracionS: 0.3 }])).map((v, i) => v * g(i));
    const r = await correrArnes({ ...(await wavs(mezcla)), eventos: EVS, conMusica: false });
    expect(nombre(r, "solo efectos").ok).toBe(false);
  });

  it("con música: solo efectos se salta y parecido con la voz se sigue exigiendo", async () => {
    const limpia = suma(VOZ, musica(VOZ.length));
    const musicaWav = join(dir, "musica.wav");
    await writeFile(musicaWav, encodeWav16(toPcm16(musica(VOZ.length)), SR));
    const ok = await correrArnes({ ...(await wavs(limpia)), eventos: EVS, conMusica: true, musicaWav });
    expect(ok.ok).toBe(true);
    expect(nombre(ok, "solo efectos").detalle).toMatch(/música/);
    const mala = suma(VOZ, musica(VOZ.length, 0.008), copia(VOZ, 4.1, -22));
    const r = await correrArnes({ ...(await wavs(mala)), eventos: EVS, conMusica: true });
    expect(r.ok).toBe(false);
    expect(nombre(r, "parecido con la voz").ok).toBe(false);
    expect(nombre(r, "solo efectos").ok).toBe(true);
  });

  it("45 s a 48 kHz corren en pocos segundos", async () => {
    const larga = habla(45, 11);
    const w = await wavs(suma(larga, rafagas(larga.length, EVS)), larga);
    const t0 = Date.now();
    const r = await correrArnes({ ...w, eventos: EVS, conMusica: false });
    expect(r.ok).toBe(true);
    expect(Date.now() - t0).toBeLessThan(8000);
  }, 20000);

  it("ArnesFalloError nombra el chequeo y el segundo", () => {
    const e = new ArnesFalloError([{ nombre: "vacíos", ok: false, detalle: "0,7 s sin voz", segundo: 10.2 }]);
    expect(e.message).toMatch(/vacíos/);
    expect(e.message).toMatch(/10,2/);
  });
});

/** A voiced voice: harmonics of a 118 Hz pitch under syllable envelopes (a period divides many small delays, the worst case for a delay search). */
function vozArmonica(seconds: number): Float32Array {
  const base = habla(seconds, 11);
  const y = new Float32Array(base.length);
  for (let i = 0; i < y.length; i++) {
    const t = i / SR;
    let v = 0;
    for (let k = 1; k <= 12; k++) v += Math.sin(2 * Math.PI * 118 * k * t + k) / k;
    y[i] = Math.abs(base[i]!) > 0 ? 0.35 * v * Math.min(1, Math.abs(base[i]!) * 4) : 0;
  }
  return y;
}

/** A voiced voice as a function of continuous time, so a delay that is not a whole number of samples can be made exactly. */
const vozContinua = (seconds: number, retardoS = 0, ganancia = 1): Float32Array => {
  const f = (t: number) => {
    const env = Math.max(0, Math.sin(2 * Math.PI * 2.3 * t) ** 2) * (0.7 + 0.3 * Math.sin(2 * Math.PI * 0.7 * t));
    let v = 0;
    for (let k = 1; k <= 20; k++) v += Math.sin(2 * Math.PI * 131 * k * t + 0.4 * k) / k ** 0.8;
    return 0.3 * env * v;
  };
  return Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => ganancia * f(i / SR - retardoS));
};

describe("alinear: el limitador atrasa la mezcla una fracción de muestra (no un número entero)", () => {
  const VOZC = vozContinua(25);
  for (const ms of [1.0, 1.0 + 0.4 / 48, 6.4, 6.13]) {
    it(`retraso de ${ms.toFixed(3)} ms: tras alinear, el residuo queda bajo −50 dBFS (solo efectos pasa)`, () => {
      const mezcla = vozContinua(25, ms / 1000, 0.7);
      const { mezcla: alineada } = alinear(mezcla, VOZC);
      const r = residuo(alineada, VOZC).residuo;
      expect(soloEfectos(r, []).ok, `${ms} ms`).toBe(true);
    });
  }
  it("una voz sin retraso ni cambios no se toca", () => {
    expect(alinear(escala(VOZC, 0.7), VOZC).retrasoMs).toBe(0);
  });
});

describe("el limitador mueve la ganancia en milisegundos, no en décimas de segundo", () => {
  const VOZC = vozContinua(25);
  /** A true-peak limiter: gain dips of 25 % that fall in 1 ms and come back in 20 ms, on every loud peak of the voice. */
  const limitada = (x: Float32Array): Float32Array => {
    const y = new Float32Array(x.length);
    let g = 1;
    for (let i = 0; i < x.length; i++) {
      const objetivo = Math.abs(x[i]!) > 0.2 ? 0.2 / Math.abs(x[i]!) : 1;
      g = objetivo < g ? g + (objetivo - g) / (0.001 * SR) : g + (1 - g) / (0.02 * SR);
      y[i] = 0.7 * g * x[i]!;
    }
    return y;
  };
  it("una voz limpia que pasó por un limitador rápido pasa «solo efectos» y «parecido con la voz»", () => {
    const r = residuo(limitada(VOZC), VOZC).residuo;
    expect(soloEfectos(r, []).ok).toBe(true);
  });
  it("y con un eco a 120 ms encima de esa misma voz limitada, el eco sigue fallando", () => {
    const m = limitada(suma(VOZC, copia(VOZC, 0.12, -16)));
    expect(eco(m, VOZC).ok).toBe(false);
    expect(parecidoConVoz(residuo(m, VOZC).residuo, VOZC).ok).toBe(false);
  });
});

describe("alinear: un doble de 25 a 40 ms es un eco, no un retraso del limitador", () => {
  const VOZH = vozArmonica(25);
  const conDoble = (ms: number, db: number) => escala(suma(VOZH, copia(VOZH, ms / 1000, db)), 0.7);
  for (const ms of [28, 40]) {
    it(`voz armónica doblada a ${ms} ms y −6 dB: el eco falla aunque se alinee antes`, () => {
      const { mezcla } = alinear(conDoble(ms, -6), VOZH);
      expect(eco(mezcla, VOZH).ok, `${ms} ms`).toBe(false);
    });
  }
  it("el retraso del limitador (6 ms) sí se alinea y la voz limpia pasa", () => {
    const retraso = Math.round(0.006 * SR);
    const mezcla = new Float32Array(VOZH.length);
    for (let i = retraso; i < mezcla.length; i++) mezcla[i] = 0.7 * VOZH[i - retraso]!;
    const { mezcla: alineada, retrasoMs } = alinear(mezcla, VOZH);
    expect(retrasoMs).toBeCloseTo(6, 0);
    expect(eco(alineada, VOZH).ok).toBe(true);
    expect(parecidoConVoz(residuo(alineada, VOZH).residuo, VOZH).ok).toBe(true);
  });
  it("nunca busca un retraso de 20 ms o más (ecoMinMs es 25)", () => {
    const retraso = Math.round(0.02 * SR);
    const mezcla = new Float32Array(VOZH.length);
    for (let i = retraso; i < mezcla.length; i++) mezcla[i] = 0.7 * VOZH[i - retraso]!;
    expect(Math.abs(alinear(mezcla, VOZH).retrasoMs)).toBeLessThan(13);
  });
});

describe("alinear", () => {
  it("una mezcla retrasada unos milisegundos (el limitador la atrasa) se alinea con la voz y ya no deja un residuo parecido a la voz", () => {
    const retraso = Math.round(0.006 * SR);
    const mezcla = new Float32Array(VOZ.length);
    for (let i = retraso; i < mezcla.length; i++) mezcla[i] = 0.7 * VOZ[i - retraso]!;
    const energia = (x: Float32Array) => x.reduce((acc, v) => acc + v * v, 0);
    const { mezcla: alineada, retrasoMs } = alinear(mezcla, VOZ);
    expect(retrasoMs).toBeCloseTo(6, 0);
    expect(energia(residuo(alineada, VOZ).residuo)).toBeLessThan(energia(residuo(mezcla, VOZ).residuo) / 20);
    expect(parecidoConVoz(residuo(alineada, VOZ).residuo, VOZ).ok).toBe(true);
  });
  it("una mezcla ya alineada no se toca", () => {
    const { mezcla, retrasoMs } = alinear(escala(VOZ, 0.7), VOZ);
    expect(retrasoMs).toBe(0);
    expect(mezcla.length).toBe(VOZ.length);
  });
  it("un eco de verdad a 120 ms sigue sin pasar aunque la mezcla venga retrasada", () => {
    const retraso = Math.round(0.006 * SR);
    const base = suma(VOZ, copia(VOZ, 0.12, -16));
    const mezcla = new Float32Array(base.length);
    for (let i = retraso; i < mezcla.length; i++) mezcla[i] = base[i - retraso]!;
    const { mezcla: alineada } = alinear(mezcla, VOZ);
    expect(eco(alineada).ok).toBe(false);
    expect(parecidoConVoz(residuo(alineada, VOZ).residuo, VOZ).ok).toBe(false);
  });
});
