import { describe, expect, it } from "vitest";
import { boundaryFromContentType, MultipartError, parseMultipart, type MultipartEvent } from "../../src/panel/multipart.ts";

const BOUNDARY = "----TestBoundary7MA4YWxk";

interface Part {
  name: string;
  filename?: string;
  contentType?: string;
  data: Buffer;
}

function body(parts: Part[], boundary = BOUNDARY, preamble = ""): Buffer {
  const out: Buffer[] = [Buffer.from(preamble)];
  for (const p of parts) {
    const disp = `form-data; name="${p.name}"${p.filename === undefined ? "" : `; filename="${p.filename}"`}`;
    const ct = p.contentType ? `\r\nContent-Type: ${p.contentType}` : "";
    out.push(Buffer.from(`--${boundary}\r\nContent-Disposition: ${disp}${ct}\r\n\r\n`), p.data, Buffer.from("\r\n"));
  }
  out.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(out);
}

async function* chunked(buf: Buffer, size: number): AsyncGenerator<Buffer> {
  for (let i = 0; i < buf.length; i += size) yield buf.subarray(i, i + size);
}

interface Collected {
  name: string | null;
  filename: string | null;
  contentType: string | null;
  data: Buffer;
}

async function collect(events: AsyncIterable<MultipartEvent>): Promise<Collected[]> {
  const parts: Collected[] = [];
  let current: { head: Omit<Collected, "data">; chunks: Buffer[] } | null = null;
  for await (const ev of events) {
    if (ev.type === "start") current = { head: { name: ev.name, filename: ev.filename, contentType: ev.contentType }, chunks: [] };
    else if (ev.type === "data") current!.chunks.push(Buffer.from(ev.data));
    else {
      parts.push({ ...current!.head, data: Buffer.concat(current!.chunks) });
      current = null;
    }
  }
  return parts;
}

const PARTS: Part[] = [
  { name: "nota", data: Buffer.from("hola") },
  { name: "tomas", filename: "a.mp4", contentType: "video/mp4", data: Buffer.from("\0\0\0\x18ftypmp42 datos del video") },
  { name: "tomas", filename: "b.mov", contentType: "video/quicktime", data: Buffer.alloc(0) },
];

describe("boundaryFromContentType", () => {
  it("reads a plain and a quoted boundary", () => {
    expect(boundaryFromContentType("multipart/form-data; boundary=abc123")).toBe("abc123");
    expect(boundaryFromContentType('multipart/form-data; boundary="a b-c"')).toBe("a b-c");
    expect(boundaryFromContentType("Multipart/Form-Data;charset=utf-8; Boundary=xyz")).toBe("xyz");
  });

  it("returns null when it is not multipart or the boundary is missing or invalid", () => {
    expect(boundaryFromContentType(undefined)).toBeNull();
    expect(boundaryFromContentType("application/json")).toBeNull();
    expect(boundaryFromContentType("multipart/form-data")).toBeNull();
    expect(boundaryFromContentType(`multipart/form-data; boundary=${"x".repeat(71)}`)).toBeNull();
  });
});

describe("parseMultipart", () => {
  it("parses fields and files from a single chunk", async () => {
    const parts = await collect(parseMultipart(chunked(body(PARTS), 1 << 20), BOUNDARY));
    expect(parts).toHaveLength(3);
    expect(parts[0]).toMatchObject({ name: "nota", filename: null, contentType: null });
    expect(parts[0]?.data.toString()).toBe("hola");
    expect(parts[1]).toMatchObject({ name: "tomas", filename: "a.mp4", contentType: "video/mp4" });
    expect(parts[1]?.data.equals(PARTS[1]!.data)).toBe(true);
    expect(parts[2]?.data.length).toBe(0);
  });

  it.each([1, 2, 3, 5, 7, 11, 64])("gives the same result when the body arrives in %i-byte chunks (boundary split across chunks)", async (size) => {
    const parts = await collect(parseMultipart(chunked(body(PARTS), size), BOUNDARY));
    expect(parts.map((p) => p.data.toString("hex"))).toEqual(PARTS.map((p) => p.data.toString("hex")));
    expect(parts.map((p) => p.filename)).toEqual([null, "a.mp4", "b.mov"]);
  });

  it("does not cut file data that contains lookalikes of the delimiter", async () => {
    const tricky = Buffer.from(`abc\r\n--${BOUNDARY.slice(0, 8)}xyz\r\n--\r\n-${BOUNDARY}\r\n`);
    for (const size of [1, 4, 9, 4096]) {
      const parts = await collect(parseMultipart(chunked(body([{ name: "f", filename: "x.mp4", data: tricky }]), size), BOUNDARY));
      expect(parts[0]?.data.equals(tricky)).toBe(true);
    }
  });

  it("emits data in pieces without holding the whole file", async () => {
    const big = Buffer.alloc(200_000, 7);
    let maxPiece = 0;
    let total = 0;
    for await (const ev of parseMultipart(chunked(body([{ name: "f", filename: "x.mp4", data: big }]), 16_384), BOUNDARY)) {
      if (ev.type === "data") {
        maxPiece = Math.max(maxPiece, ev.data.length);
        total += ev.data.length;
      }
    }
    expect(total).toBe(big.length);
    expect(maxPiece).toBeLessThanOrEqual(16_384 + 100);
  });

  it("ignores a preamble before the first boundary", async () => {
    const parts = await collect(parseMultipart(chunked(body(PARTS, BOUNDARY, "esto se ignora\r\n"), 5), BOUNDARY));
    expect(parts).toHaveLength(3);
  });

  it("throws MultipartError when the body is truncated", async () => {
    const full = body(PARTS);
    await expect(collect(parseMultipart(chunked(full.subarray(0, full.length - 20), 9), BOUNDARY))).rejects.toBeInstanceOf(MultipartError);
  });

  it("throws MultipartError when the part headers never end", async () => {
    const bad = Buffer.concat([Buffer.from(`--${BOUNDARY}\r\n`), Buffer.alloc(40_000, 0x61)]);
    await expect(collect(parseMultipart(chunked(bad, 1000), BOUNDARY))).rejects.toBeInstanceOf(MultipartError);
  });

  it("keeps a path-looking filename as plain text (it is the consumer that must never trust it)", async () => {
    const parts = await collect(parseMultipart(chunked(body([{ name: "f", filename: "../../etc/pass wd.mp4", data: Buffer.from("x") }]), 6), BOUNDARY));
    expect(parts[0]?.filename).toBe("../../etc/pass wd.mp4");
  });
});
