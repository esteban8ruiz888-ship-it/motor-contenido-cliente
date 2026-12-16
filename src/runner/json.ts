/** Extracts a JSON value from model text: plain, fenced ```json block, or surrounded by prose. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const candidates: string[] = [trimmed];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fence?.[1]) candidates.push(fence[1].trim());
  const spans: { start: number; text: string }[] = [];
  for (const [open, close] of [["{", "}"], ["[", "]"]] as const) {
    const start = trimmed.indexOf(open);
    const end = trimmed.lastIndexOf(close);
    if (start !== -1 && end > start) spans.push({ start, text: trimmed.slice(start, end + 1) });
  }
  // The outermost value starts first.
  spans.sort((a, b) => a.start - b.start);
  candidates.push(...spans.map((s) => s.text));
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      // try the next candidate
    }
  }
  throw new Error("No valid JSON found in model output");
}
