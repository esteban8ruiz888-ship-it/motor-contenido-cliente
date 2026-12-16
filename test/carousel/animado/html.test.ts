import { describe, expect, it } from "vitest";
import { auditarTextos, laminaHtml, revisarLamina, textosDelHtml } from "../../../src/carousel/animado/html.ts";
import { planLamina, textosPermitidos, zonasDe } from "../../../src/carousel/animado/plan.ts";
import type { Slide } from "../../../src/carousel/schema.ts";
import { DEFAULT_ESTILO } from "../../../src/edit/style.ts";
import { slides } from "../helpers.ts";

const estilo = DEFAULT_ESTILO;
const handle = "@marca";
const keyword = "GUIA";
const html = (s: Slide, i = 0) => {
  const plan = planLamina(s, i, { estilo, conSonido: false, handle, tienePng: true, keyword });
  return { plan, out: laminaHtml(plan, { slide: s, estilo, acento: estilo.graficos.acento.principal, handle, keyword, pngRel: "assets/slide.png" }) };
};
const todas: Slide[] = [...Object.values(slides).map((f) => f()), slides.cta({ commentPrompt: "Comenta cuántos mensajes respondes" })];

describe("laminaHtml", () => {
  it("estructura válida, salidas dentro del último cuadro (foco 3), determinista", () => {
    for (const [i, s] of todas.entries()) {
      const { plan, out } = html(s, i);
      expect(out.html.match(/id="root"/g)).toHaveLength(1);
      const clips = [...out.html.matchAll(/<div class="clip ([^"]*)"[^>]*?data-start="([\d.]+)" data-duration="([\d.]+)"/g)];
      expect(clips.length).toBeGreaterThan(0);
      expect(out.html.match(/class="clip /g)).toHaveLength(clips.length);
      for (const [, clase, start, dur] of clips) {
        if (clase!.includes("k-marca")) continue;
        expect(Number(start) + Number(dur)).toBeLessThanOrEqual(plan.finS + 0.001);
      }
      expect(laminaHtml(plan, { slide: s, estilo, acento: estilo.graficos.acento.principal, handle, keyword, pngRel: "assets/slide.png" }).html).toBe(out.html);
    }
  });
  it("la marca no se anima", () => {
    const { out } = html(slides.cover());
    const marca = /<div class="clip k-marca"[^>]*>.*?<\/div>/.exec(out.html)![0];
    expect(marca).not.toContain("animation");
  });
  it("@font-face por cada archivo de letra, con el nombre codificado", () => {
    const { out } = html(slides.cover());
    expect(out.fuentes.map((f) => f.archivo)).toContain("Montserrat[wght].ttf");
    expect(out.html).toContain('src:url("assets/fonts/Montserrat%5Bwght%5D.ttf")');
  });
});

describe("auditoría de textos (foco 2)", () => {
  it("cada texto dibujado es parte del texto aprobado o del handle", () => {
    for (const [i, s] of todas.entries()) {
      const { out } = html(s, i);
      expect(auditarTextos(out.textos, textosPermitidos(s, handle, keyword))).toEqual([]);
    }
  });
  it("un título hostil queda escapado y la auditoría pasa", () => {
    const s = slides.problem({ heading: "<img onerror=x> 350 millones" });
    const { out } = html(s, 1);
    expect(out.html).not.toContain("<img onerror");
    expect(auditarTextos(out.textos, textosPermitidos(s, handle, keyword))).toEqual([]);
  });
  it("la auditoría muerde: un texto agregado falla", () => {
    const s = slides.cover();
    const plan = planLamina(s, 0, { estilo, conSonido: false, handle, tienePng: true });
    const extra = [{ css: [], clips: '<div class="clip x" data-start="0.2" data-duration="1">Gana 1000 dólares</div>', fuentes: [] }];
    const out = laminaHtml(plan, { slide: s, estilo, acento: "#FFFFFF", handle, extra });
    expect(auditarTextos(out.textos, textosPermitidos(s, handle, null))).toEqual(["Gana 1000 dólares"]);
  });
  it("textosDelHtml desescapa", () => {
    expect(textosDelHtml("<body><div>a &amp; b &lt;c&gt;</div><span> </span></body>")).toEqual(["a & b <c>"]);
  });
});

describe("encaje (foco 1)", () => {
  it("35 caracteres: portada con el título apilado dentro de su zona", () => {
    const s = slides.cover({ heading: "El error que *te cuesta* cada día" });
    const { plan, out } = html(s);
    expect(plan.diseno).toBe("portada");
    const z = zonasDe("portada", estilo).titulo;
    const g = estilo.graficos.gancho;
    const alto = plan.titulo!.reduce((a, l) => a + (l.chica ? plan.tituloPx!.chicaPx : plan.tituloPx!.px) * g.interlineaEm, 0);
    expect(alto).toBeLessThanOrEqual(z.abajoPx - z.arribaPx);
    expect(out.html).toContain("g-gancho");
  });
  it("70 caracteres: fija, una sola imagen y nada del título en el HTML", () => {
    const s = slides.problem({ heading: "Respondes siempre lo mismo a cada cliente que pregunta por *precios* cada día" });
    const { plan, out } = html(s, 1);
    expect(plan.diseno).toBe("fija");
    expect(out.html.match(/<img /g)).toHaveLength(1);
    expect(out.html).not.toMatch(/RESPONDES|Respondes/);
    expect(out.textos).toEqual([]);
  });
  it("una lámina fija sin imagen da un error claro", () => {
    const s = slides.step();
    const plan = planLamina(s, 2, { estilo, conSonido: false, handle, tienePng: true });
    expect(() => laminaHtml(plan, { slide: s, estilo, acento: "#FFFFFF", handle })).toThrow(/No encuentro la imagen de la lámina 3/);
  });
  it("la cifra se dibuja con cifraHtml, en un solo lugar", () => {
    const { out } = html(slides.proof({ stat: { value: "5 horas", label: "ahorradas por semana" } }), 4);
    expect(out.html.match(/class="cf"/g)).toHaveLength(1);
    expect(out.html).toContain('class="cu"');
  });
});

describe("lo que la imagen muestra también se anima (hallazgo 1)", () => {
  it("la lámina de cierre dibuja el título del regalo, escapado", () => {
    const s = slides.cta({ giftTitle: "Guía <de> 5 pasos & más" });
    const { plan, out } = html(s, 6);
    expect(plan.diseno).not.toBe("fija");
    expect(out.textos).toContain("Guía <de> 5 pasos & más");
    expect(out.html).toContain("Guía &lt;de&gt; 5 pasos &amp; más");
    expect(auditarTextos(out.textos, textosPermitidos(s, handle, keyword))).toEqual([]);
  });
  it("un paso sin recuadro muestra «Paso N» como la imagen", () => {
    const s = slides.step({ visual: undefined, stepNumber: 2 });
    const { plan, out } = html(s, 2);
    expect(plan.diseno).toBe("titulo-cuerpo");
    expect(out.textos).toContain("Paso 2");
    expect(auditarTextos(out.textos, textosPermitidos(s, handle, keyword))).toEqual([]);
  });
});

describe("lista ajustada (hallazgo 4)", () => {
  it("las filas se dibujan al tamaño y en la zona que decidió el plan", () => {
    const items = ["Responder los mensajes de siempre", "Agendar las citas de la semana ya", "Enviar cada cotización a tiempo!", "Avisar cuando falta inventario.."];
    const s = slides.list({ items });
    const { plan, out } = html(s, 2);
    expect(plan.diseno).toBe("lista");
    expect(plan.itemPx).toBeLessThan(estilo.carrusel.itemPx);
    expect(out.html.match(new RegExp(`class="k-txt k-fila" style="font-size:${plan.itemPx}px`, "g"))).toHaveLength(4);
    expect(out.html).toContain(`.k-cont{position:absolute;top:${plan.zonas!.contenido.arribaPx}px;height:${plan.zonas!.contenido.abajoPx - plan.zonas!.contenido.arribaPx}px`);
    expect(out.html).toContain(`.g-pila{position:absolute;top:${plan.zonas!.titulo.arribaPx}px;height:${plan.zonas!.titulo.abajoPx - plan.zonas!.titulo.arribaPx}px`);
  });
});

describe("auditoría por palabras enteras (hallazgo 7)", () => {
  const p = (...t: string[]) => t.map((x) => x.toLowerCase());
  it("un «5» suelto no pasa porque el texto diga «15»", () => {
    expect(auditarTextos(["5"], p("Ahorré 15 horas"))).toEqual(["5"]);
    expect(auditarTextos(["5 horas"], p("Ahorré 15 horas"))).toEqual(["5 horas"]);
    expect(auditarTextos(["15"], p("Ahorré 15 horas"))).toEqual([]);
    expect(auditarTextos(["HORAS"], p("Ahorré 15 horas"))).toEqual([]);
  });
  it("las líneas del título son palabras seguidas del texto; desordenadas o partidas, no", () => {
    expect(auditarTextos(["LO MISMO"], p("respondes lo mismo una y otra vez"))).toEqual([]);
    expect(auditarTextos(["MISMO LO"], p("respondes lo mismo una y otra vez"))).toEqual(["MISMO LO"]);
    expect(auditarTextos(["MIS"], p("respondes lo mismo una y otra vez"))).toEqual(["MIS"]);
  });
  it("revisarLamina junta la auditoría y la costura del loop", () => {
    const s = slides.cover();
    const { plan, out } = html(s);
    expect(revisarLamina(plan, out.textos, textosPermitidos(s, handle, keyword))).toEqual([]);
    const rota = { ...plan, bloques: plan.bloques.map((b) => (b.tipo === "pie" ? { ...b, salidaFinS: plan.frames / 30 } : b)) };
    expect(revisarLamina(rota, [...out.textos, "Gana 1000 dólares"], textosPermitidos(s, handle, keyword)).join(" ")).toMatch(/último cuadro.*Gana 1000 dólares|Gana 1000 dólares.*último cuadro/);
  });
});
