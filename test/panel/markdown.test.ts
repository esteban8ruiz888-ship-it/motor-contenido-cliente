import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../../src/panel/markdown.ts";

describe("renderMarkdown", () => {
  it("renders headings, paragraphs, lists, bold and inline code", () => {
    const out = renderMarkdown("# Titulo\n\nHola **mundo** con `codigo`.\n\n- uno\n- dos\n\n## Sub\nlinea\nsegunda");
    expect(out).toContain("<h1>Titulo</h1>");
    expect(out).toContain("<p>Hola <strong>mundo</strong> con <code>codigo</code>.</p>");
    expect(out).toContain("<ul><li>uno</li><li>dos</li></ul>");
    expect(out).toContain("<h2>Sub</h2>");
    expect(out).toContain("<p>linea<br>segunda</p>");
  });

  it("outputs raw HTML in the source as text", () => {
    const out = renderMarkdown('<script>alert(1)</script>\n\n- <img src=x onerror=alert(1)>\n\n# <b>x</b>');
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<b>");
    expect(out).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("does not interpret markdown inside inline code", () => {
    expect(renderMarkdown("`**no**`")).toContain("<code>**no**</code>");
  });

  it("renders only https links", () => {
    const ok = renderMarkdown("[sitio](https://example.com/a?b=1&c=2)");
    expect(ok).toContain('<a href="https://example.com/a?b=1&amp;c=2" rel="noopener noreferrer">sitio</a>');
    for (const bad of ["javascript:alert(1)", "http://example.com", "data:text/html,x"]) {
      const out = renderMarkdown(`[clic](${bad})`);
      expect(out).not.toContain("<a ");
      expect(out).not.toContain("href");
    }
  });

  it("cannot break out of the href attribute", () => {
    const out = renderMarkdown('[x](https://e.com/"onmouseover="alert(1))');
    expect(out).not.toMatch(/href="[^"]*"[^>]*onmouseover/);
  });
});
