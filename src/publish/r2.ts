// Cloudflare R2 through its S3-compatible API. The bucket stays private: Instagram reads each file
// through a short-lived presigned GET URL and the object is deleted when the publication ends.
// https://developers.cloudflare.com/r2/api/s3/api/ and https://developers.cloudflare.com/r2/api/s3/presigned-urls/
import { createReadStream } from "node:fs";
import { presignUrl, signRequest } from "./sigv4.ts";

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

export interface ObjectStorage {
  /** Uploads a file by streaming it (a reel can be 300 MB); `size` must be the file's exact byte length. */
  put(key: string, file: { path: string; size: number }, contentType: string): Promise<void>;
  /** A GET URL valid for `ttlSec` seconds (at most one hour). Treat it as a secret: it grants read access. */
  presignGet(key: string, ttlSec: number): string;
  delete(key: string): Promise<void>;
}

export const MAX_PRESIGN_TTL_SEC = 3600;
const KEY = /^[A-Za-z0-9._-]{1,200}$/;

export type R2ConfigResult = { ok: true; config: R2Config } | { ok: false; missing: string[] };

const R2_VARS = [
  ["R2_ACCOUNT_ID", "accountId"],
  ["R2_ACCESS_KEY_ID", "accessKeyId"],
  ["R2_SECRET_ACCESS_KEY", "secretAccessKey"],
  ["R2_BUCKET", "bucket"],
] as const;

export function r2ConfigFromEnv(env: Record<string, string | undefined>): R2ConfigResult {
  const missing = R2_VARS.filter(([name]) => !env[name]?.trim()).map(([name]) => name as string);
  if (missing.length > 0) return { ok: false, missing };
  const config = Object.fromEntries(R2_VARS.map(([name, field]) => [field, env[name]!.trim()])) as unknown as R2Config;
  return { ok: true, config };
}

export interface R2Options extends R2Config {
  /** Base URL of the S3 API; defaults to https://<account>.r2.cloudflarestorage.com. Only tests point it elsewhere (a loopback server). */
  endpoint?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

export function createR2Storage(opts: R2Options): ObjectStorage {
  const { accountId, accessKeyId, secretAccessKey, bucket, fetchImpl = fetch, now = () => new Date() } = opts;
  const endpoint = opts.endpoint ?? `https://${accountId}.r2.cloudflarestorage.com`;
  const host = opts.endpoint ? new URL(endpoint).host : `${accountId}.r2.cloudflarestorage.com`;
  const creds = { accessKeyId, secretAccessKey };
  const target = { region: "auto", service: "s3" } as const;

  const pathOf = (key: string): string => {
    if (!KEY.test(key)) throw new Error("Clave de objeto no válida.");
    return `/${bucket}/${key}`;
  };

  async function send(method: "PUT" | "DELETE", key: string, init: { file?: { path: string; size: number }; contentType?: string }): Promise<Response> {
    const path = pathOf(key);
    const headers = signRequest({ ...creds, ...target, host, method, path, date: now(), headers: init.contentType ? { "content-type": init.contentType } : {} });
    const request: RequestInit & { duplex?: "half" } = { method, headers };
    if (init.file) {
      // Streamed from disk with an explicit length: R2 does not take chunked uploads, and 300 MB must not sit in memory.
      headers["content-length"] = String(init.file.size);
      request.body = createReadStream(init.file.path) as unknown as RequestInit["body"];
      request.duplex = "half";
    }
    try {
      // Only the status is ever reported: error text from the network layer could echo the signed URL.
      return await fetchImpl(`${endpoint}${path}`, request);
    } catch {
      throw new Error(`R2 ${method} falló: no se pudo conectar.`);
    }
  }

  /** The response body is never read; cancelling it frees the connection. */
  async function release(res: Response): Promise<void> {
    await res.body?.cancel().catch(() => undefined);
  }

  return {
    async put(key, file, contentType) {
      const res = await send("PUT", key, { file, contentType });
      await release(res);
      if (!res.ok) throw new Error(`R2 PUT falló con HTTP ${res.status}.`);
    },
    presignGet(key, ttlSec) {
      if (ttlSec > MAX_PRESIGN_TTL_SEC) throw new Error("El enlace temporal no puede durar más de 1 hora (3600 s).");
      return presignUrl({ ...creds, ...target, host: `${accountId}.r2.cloudflarestorage.com`, method: "GET", path: pathOf(key), expiresSec: ttlSec, date: now() });
    },
    async delete(key) {
      const res = await send("DELETE", key, {});
      await release(res);
      if (!res.ok && res.status !== 404) throw new Error(`R2 DELETE falló con HTTP ${res.status}.`);
    },
  };
}
