/**
 * Minimal streaming parser for multipart/form-data bodies (RFC 7578), with no dependencies.
 *
 * It is a pull-based async generator: the consumer awaits whatever it does with each `data` piece (for example a
 * disk write) before the next chunk is read from the source, so memory stays bounded by one chunk plus the
 * delimiter length no matter how large a file is.
 */

export type MultipartEvent =
  | { type: "start"; name: string | null; filename: string | null; contentType: string | null }
  | { type: "data"; data: Buffer }
  | { type: "end" };

export class MultipartError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MultipartError";
  }
}

const MAX_HEADER_BYTES = 16 * 1024;
const MAX_BOUNDARY_CHARS = 70;
const CRLF = Buffer.from("\r\n");
const HEADER_END = Buffer.from("\r\n\r\n");

/** The boundary of a `multipart/form-data` Content-Type, or null when it is not one or the boundary is unusable. */
export function boundaryFromContentType(contentType: string | undefined): string | null {
  if (!contentType) return null;
  const type = /^\s*multipart\/form-data\s*;(.*)$/is.exec(contentType);
  if (!type) return null;
  const param = /(?:^|;)\s*boundary\s*=\s*(?:"([^"]+)"|([^\s;]+))/i.exec(type[1] ?? "");
  const boundary = param?.[1] ?? param?.[2];
  return boundary && boundary.length <= MAX_BOUNDARY_CHARS ? boundary : null;
}

const unquote = (s: string): string => s.replace(/\\(.)/g, "$1");

function parseHeaders(block: string): { name: string | null; filename: string | null; contentType: string | null } {
  let name: string | null = null;
  let filename: string | null = null;
  let contentType: string | null = null;
  for (const line of block.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "content-disposition") {
      const n = /;\s*name="((?:[^"\\]|\\.)*)"/i.exec(value);
      const f = /;\s*filename="((?:[^"\\]|\\.)*)"/i.exec(value);
      name = n ? unquote(n[1] ?? "") : null;
      filename = f ? unquote(f[1] ?? "") : null;
    } else if (key === "content-type") {
      contentType = value;
    }
  }
  return { name, filename, contentType };
}

type State = "preamble" | "afterDelimiter" | "headers" | "body" | "done";

export async function* parseMultipart(source: AsyncIterable<Buffer>, boundary: string): AsyncGenerator<MultipartEvent> {
  const delimiter = Buffer.from(`\r\n--${boundary}`);
  const keep = delimiter.length - 1;
  // The body starts with "--boundary" and no CRLF before it: a virtual CRLF lets one delimiter match cover every case.
  let buf: Buffer = Buffer.from(CRLF);
  let state: State = "preamble";

  for await (const chunk of source) {
    buf = Buffer.concat([buf, chunk]);
    scan: while (true) {
      switch (state) {
        case "preamble": {
          const at = buf.indexOf(delimiter);
          if (at < 0) {
            buf = buf.subarray(Math.max(0, buf.length - keep));
            break scan;
          }
          buf = buf.subarray(at + delimiter.length);
          state = "afterDelimiter";
          continue;
        }
        case "afterDelimiter": {
          if (buf.length < 2) break scan;
          if (buf[0] === 0x2d && buf[1] === 0x2d) {
            state = "done";
            buf = Buffer.alloc(0);
          } else if (buf[0] === 0x0d && buf[1] === 0x0a) {
            buf = buf.subarray(2);
            state = "headers";
          } else {
            throw new MultipartError("El formato del formulario no es válido.");
          }
          continue;
        }
        case "headers": {
          if (buf.length >= 2 && buf.subarray(0, 2).equals(CRLF)) {
            buf = buf.subarray(2); // a part with no headers at all
            yield { type: "start", name: null, filename: null, contentType: null };
            state = "body";
            continue;
          }
          const at = buf.indexOf(HEADER_END);
          if (at < 0) {
            if (buf.length > MAX_HEADER_BYTES) throw new MultipartError("Las cabeceras de una parte son demasiado largas.");
            break scan;
          }
          const head = parseHeaders(buf.subarray(0, at).toString("utf8"));
          buf = buf.subarray(at + HEADER_END.length);
          state = "body";
          yield { type: "start", ...head };
          continue;
        }
        case "body": {
          const at = buf.indexOf(delimiter);
          if (at >= 0) {
            if (at > 0) yield { type: "data", data: buf.subarray(0, at) };
            yield { type: "end" };
            buf = buf.subarray(at + delimiter.length);
            state = "afterDelimiter";
            continue;
          }
          const safe = buf.length - keep;
          if (safe > 0) {
            const piece = buf.subarray(0, safe);
            buf = buf.subarray(safe);
            yield { type: "data", data: piece };
          }
          break scan;
        }
        case "done": {
          buf = Buffer.alloc(0);
          break scan;
        }
      }
    }
  }
  if (state !== "done") throw new MultipartError("El cuerpo del formulario está incompleto.");
}
