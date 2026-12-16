import { describe, expect, it } from "vitest";
import { escapeHtml, html, layout, raw } from "../../src/panel/html.ts";

describe("html tagged template", () => {
  it("escapes every interpolated value by default", () => {
    const evil = `<script>alert("x")</script> & 'q'`;
    const out = html`<p>${evil}</p>`.value;
    expect(out).toBe("<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39;</p>");
  });

  it("lets raw() through untouched, and only raw()", () => {
    expect(html`<b>${raw("<i>ok</i>")}</b>`.value).toBe("<b><i>ok</i></b>");
    expect(html`<b>${"<i>no</i>"}</b>`.value).toBe("<b>&lt;i&gt;no&lt;/i&gt;</b>");
  });

  it("nests html results without double escaping and flattens arrays", () => {
    const items = ["a<", "b"].map((t) => html`<li>${t}</li>`);
    expect(html`<ul>${items}</ul>`.value).toBe("<ul><li>a&lt;</li><li>b</li></ul>");
    expect(html`<ul>${["x&"]}</ul>`.value).toBe("<ul>x&amp;</ul>");
  });

  it("renders null, undefined and false as nothing, and numbers as text", () => {
    expect(html`[${null}${undefined}${false}${0}]`.value).toBe("[0]");
  });

  it("escapeHtml handles the five dangerous characters", () => {
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
  });
});

describe("layout", () => {
  it("builds a full document with an embedded stylesheet, the tab bar and no scripts or third-party assets", () => {
    const doc = layout({ title: "Hoy <x>", nav: html`<a href="/guiones">Guiones</a>`, body: html`<h1>Hola</h1>`, active: "hoy" });
    expect(doc.startsWith("<!doctype html>")).toBe(true);
    expect(doc).toContain("<title>Hoy &lt;x&gt;</title>");
    expect(doc).toContain('<a href="/" class="tab on" aria-current="page">');
    expect(doc).toContain("color-scheme: light");
    expect(doc).toContain('name="viewport"');
    expect(doc).toContain("<h1>Hola</h1>");
    expect(doc).not.toContain("<script");
    expect(doc).not.toMatch(/https?:\/\//);
    expect(doc).not.toMatch(/<link\b|@import/);
  });

  it("en pantalla ancha la barra negra llega hasta el final de la página, por larga que sea (no solo hasta la altura de la ventana)", () => {
    const doc = layout({ title: "Larga", nav: html``, body: html`<p>x</p>`, active: "hoy" });
    expect(doc).toContain("background-size: 240px 100%, 26px 26px, 26px 26px");
    expect(doc).toContain("min-height: 100vh");
  });
});
