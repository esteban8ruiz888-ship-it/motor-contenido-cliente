import { escapeHtml } from "./html.ts";

/** Inline formatting on text that is already escaped: code spans, bold, and https-only links. */
function inline(escaped: string): string {
  return escaped
    .split(/(`[^`]+`)/)
    .map((part) => {
      if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) return `<code>${part.slice(1, -1)}</code>`;
      return part
        .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" rel="noopener noreferrer">$1</a>')
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    })
    .join("");
}

/**
 * Minimal, safe Markdown for script bodies and reports: headings, paragraphs, unordered lists,
 * bold, inline code and https links. The source is escaped first, so raw HTML comes out as text.
 */
export function renderMarkdown(source: string): string {
  const out: string[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) out.push(`<p>${paragraph.join("<br>")}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list.length > 0) out.push(`<ul>${list.map((li) => `<li>${li}</li>`).join("")}</ul>`);
    list = [];
  };

  for (const line of source.split(/\r?\n/)) {
    const heading = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    const item = /^\s*[-*]\s+(.+)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1]!.length;
      out.push(`<h${level}>${inline(escapeHtml(heading[2]!))}</h${level}>`);
    } else if (item) {
      flushParagraph();
      list.push(inline(escapeHtml(item[1]!)));
    } else if (line.trim() === "") {
      flushParagraph();
      flushList();
    } else {
      flushList();
      paragraph.push(inline(escapeHtml(line.trim())));
    }
  }
  flushParagraph();
  flushList();
  return out.join("\n");
}
