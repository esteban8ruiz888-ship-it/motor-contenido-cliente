import { randomBytes } from "node:crypto";
import { mkdir, open, readdir, rename, rm, type FileHandle } from "node:fs/promises";
import type http from "node:http";
import { extname, join } from "node:path";
import { boundaryFromContentType, MultipartError, parseMultipart } from "./multipart.ts";

export const MAX_FILE_BYTES = 2 * 1024 ** 3;
export const MAX_TOTAL_BYTES = 4 * 1024 ** 3;

export interface UploadLimits {
  fileBytes: number;
  totalBytes: number;
}

export const DEFAULT_UPLOAD_LIMITS: UploadLimits = { fileBytes: MAX_FILE_BYTES, totalBytes: MAX_TOTAL_BYTES };

export const TAKE_EXTENSIONS: readonly string[] = [".mp4", ".mov", ".m4v"];

/** Suffix of a take that is still being received; not a video extension, so nothing lists it as a take. */
const PART_SUFFIX = ".part";

/** Multipart framing adds a little on top of the file bytes, so the declared length gets some slack. */
const HEADER_SLACK_BYTES = 1024 * 1024;
const MAGIC_BYTES = 8;

/** An upload problem that maps to an HTTP status and a Spanish message for the owner. */
export class UploadError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "UploadError";
    this.status = status;
  }
}

const gb = (bytes: number): string => `${Number((bytes / 1024 ** 3).toFixed(2))} GB`;
const tooBig = (limits: UploadLimits, what: "file" | "total"): UploadError =>
  new UploadError(
    413,
    what === "file"
      ? `Un video supera el máximo de ${gb(limits.fileBytes)} por archivo. No se guardó ninguna toma de este envío.`
      : `El envío supera el máximo de ${gb(limits.totalBytes)}. No se guardó ninguna toma de este envío.`,
  );

/** True when bytes 4..8 are the `ftyp` box type of an ISO base media file (mp4, mov, m4v). */
export function hasFtypBox(head: Buffer): boolean {
  return head.length >= MAGIC_BYTES && head.subarray(4, 8).toString("latin1") === "ftyp";
}

async function nextTakeNumber(dir: string): Promise<number> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return 1;
  }
  let max = 0;
  for (const name of names) {
    const m = /^toma-(\d+)-/.exec(name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

async function writeAll(handle: FileHandle, data: Buffer): Promise<void> {
  let offset = 0;
  while (offset < data.length) {
    const { bytesWritten } = await handle.write(data, offset, data.length - offset);
    offset += bytesWritten;
  }
}

interface OpenFile {
  ext: string;
  size: number;
  head: Buffer[];
  headBytes: number;
  handle: FileHandle | null;
}

const isClientGone = (err: unknown): boolean => {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === "ERR_STREAM_PREMATURE_CLOSE" || code === "ECONNRESET" || code === "ABORT_ERR";
};

/**
 * Streams every file of a multipart request into `dir`, one write at a time (memory stays at one chunk).
 * Names are generated (`toma-<n>-<random>.<ext>`); the client filename only decides whether the extension is allowed.
 * The request is all-or-nothing: on any error every file written by this request is removed. Returns the saved names.
 */
export async function receiveTakes(req: http.IncomingMessage, dir: string, limits: UploadLimits): Promise<string[]> {
  const boundary = boundaryFromContentType(req.headers["content-type"]);
  if (!boundary) throw new UploadError(400, "El envío no es un formulario con archivos.");
  if (Number(req.headers["content-length"] ?? 0) > limits.totalBytes + HEADER_SLACK_BYTES) throw tooBig(limits, "total");

  // Files are written as `<name>.part` and renamed only when the whole request succeeded. A half-uploaded video
  // is therefore never listed or exported as a take (2026-11-20: an export during the upload recorded an 80 KB
  // stub, then leaving the page aborted the upload and the stub was removed).
  const written: { part: string; final: string }[] = [];
  let current: OpenFile | null = null;
  let mode: "field" | "skip" | "file" = "field";
  let total = 0;
  let next = await nextTakeNumber(dir);

  async function openTake(file: OpenFile): Promise<void> {
    await mkdir(dir, { recursive: true });
    const name = `toma-${next}-${randomBytes(6).toString("hex")}${file.ext}`;
    next += 1;
    const final = join(dir, name);
    const part = `${final}${PART_SUFFIX}`;
    file.handle = await open(part, "wx", 0o600);
    written.push({ part, final });
  }

  const source: AsyncIterable<Buffer> = { [Symbol.asyncIterator]: () => req.iterator({ destroyOnReturn: false }) };
  try {
    for await (const ev of parseMultipart(source, boundary)) {
      if (ev.type === "start") {
        current = null;
        if (ev.filename === null) {
          mode = "field";
        } else if (ev.filename === "") {
          mode = "skip"; // the browser sends an empty file part when nothing was chosen
        } else {
          const ext = extname(ev.filename).toLowerCase();
          if (!TAKE_EXTENSIONS.includes(ext)) {
            throw new UploadError(400, `Solo se aceptan videos ${TAKE_EXTENSIONS.join(", ")}. No se guardó ninguna toma de este envío.`);
          }
          mode = "file";
          current = { ext, size: 0, head: [], headBytes: 0, handle: null };
        }
      } else if (ev.type === "data") {
        total += ev.data.length;
        if (total > limits.totalBytes) throw tooBig(limits, "total");
        if (mode !== "file" || !current) continue;
        current.size += ev.data.length;
        if (current.size > limits.fileBytes) throw tooBig(limits, "file");
        if (current.handle) {
          await writeAll(current.handle, ev.data);
          continue;
        }
        current.head.push(Buffer.from(ev.data));
        current.headBytes += ev.data.length;
        if (current.headBytes >= MAGIC_BYTES) {
          const head = Buffer.concat(current.head);
          if (!hasFtypBox(head)) {
            throw new UploadError(400, "Uno de los archivos no parece un video válido (cabecera ftyp ausente). No se guardó ninguna toma de este envío.");
          }
          await openTake(current);
          await writeAll(current.handle!, head);
          current.head = [];
        }
      } else if (mode === "file" && current) {
        if (!current.handle) {
          throw new UploadError(400, "Uno de los archivos está vacío o no parece un video válido. No se guardó ninguna toma de este envío.");
        }
        await current.handle.close();
        current = null;
      }
    }
    for (const w of written) await rename(w.part, w.final);
    return written.map((w) => w.final.slice(dir.length + 1));
  } catch (err) {
    await (current as OpenFile | null)?.handle?.close().catch(() => undefined);
    await Promise.all(written.flatMap((w) => [rm(w.part, { force: true }), rm(w.final, { force: true })]));
    if (err instanceof UploadError) throw err;
    if (err instanceof MultipartError) throw new UploadError(400, err.message);
    if (isClientGone(err)) throw new UploadError(400, "Se cortó la conexión durante el envío. No se guardó ninguna toma.");
    throw err;
  }
}
