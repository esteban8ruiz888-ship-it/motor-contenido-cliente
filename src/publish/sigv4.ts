// AWS Signature Version 4 for S3-compatible storage (Cloudflare R2), written on node:crypto.
// Reference: https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html and
// https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
// Known-answer tests use the examples printed in those pages.
import { createHash, createHmac } from "node:crypto";

export interface Credentials {
  accessKeyId: string;
  secretAccessKey: string;
}

const ALGORITHM = "AWS4-HMAC-SHA256";
export const UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD";
const MAX_PRESIGN_SECONDS = 604_800; // S3 limit: 7 days

const sha256Hex = (data: string): string => createHash("sha256").update(data, "utf8").digest("hex");
const hmac = (key: Buffer | string, data: string): Buffer => createHmac("sha256", key).update(data, "utf8").digest();

/** RFC 3986 percent-encoding as SigV4 demands it (unreserved characters stay). */
function encode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Each path segment encoded once (S3 does not double-encode); slashes stay. */
export function encodePath(path: string): string {
  return path.split("/").map(encode).join("/");
}

function stamps(date: Date): { amzDate: string; day: string } {
  const amzDate = date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return { amzDate, day: amzDate.slice(0, 8) };
}

function signingKey(secret: string, day: string, region: string, service: string): Buffer {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, day), region), service), "aws4_request");
}

interface Target {
  method: string;
  host: string;
  /** Absolute path, not yet encoded (for example `/bucket/object-key`). */
  path: string;
  region: string;
  service: string;
  date: Date;
}

export interface PresignOptions extends Credentials, Target {
  expiresSec: number;
}

/** A URL that grants one request (`method` on `path`) for `expiresSec` seconds, signed with the query-string form. */
export function presignUrl(o: PresignOptions): string {
  if (!Number.isInteger(o.expiresSec) || o.expiresSec < 1 || o.expiresSec > MAX_PRESIGN_SECONDS) {
    throw new Error(`Presign expires must be between 1 and ${MAX_PRESIGN_SECONDS} seconds.`);
  }
  const { amzDate, day } = stamps(o.date);
  const scope = `${day}/${o.region}/${o.service}/aws4_request`;
  const params: [string, string][] = [
    ["X-Amz-Algorithm", ALGORITHM],
    ["X-Amz-Credential", `${o.accessKeyId}/${scope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(o.expiresSec)],
    ["X-Amz-SignedHeaders", "host"],
  ];
  const query = params
    .map(([k, v]) => [encode(k), encode(v)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const path = encodePath(o.path);
  const canonical = [o.method, path, query, `host:${o.host}\n`, "host", UNSIGNED_PAYLOAD].join("\n");
  const toSign = [ALGORITHM, amzDate, scope, sha256Hex(canonical)].join("\n");
  const signature = createHmac("sha256", signingKey(o.secretAccessKey, day, o.region, o.service)).update(toSign, "utf8").digest("hex");
  return `https://${o.host}${path}?${query}&X-Amz-Signature=${signature}`;
}

export interface SignRequestOptions extends Credentials, Target {
  /** Hex SHA-256 of the body, or the unsigned-payload marker (default; valid for R2 over https). */
  payloadHash?: string;
  /** Extra headers to sign (lowercase names). `host` and the x-amz-* ones are added for you. */
  headers?: Record<string, string>;
}

/** Headers (including `authorization`) for one header-signed request. */
export function signRequest(o: SignRequestOptions): Record<string, string> {
  const { amzDate, day } = stamps(o.date);
  const payloadHash = o.payloadHash ?? UNSIGNED_PAYLOAD;
  const scope = `${day}/${o.region}/${o.service}/aws4_request`;
  const signed: Record<string, string> = {};
  for (const [k, v] of Object.entries(o.headers ?? {})) signed[k.toLowerCase()] = v.trim().replace(/\s+/g, " ");
  signed.host = o.host;
  signed["x-amz-content-sha256"] = payloadHash;
  signed["x-amz-date"] = amzDate;
  const names = Object.keys(signed).sort();
  const canonicalHeaders = names.map((n) => `${n}:${signed[n]}\n`).join("");
  const signedHeaders = names.join(";");
  const canonical = [o.method, encodePath(o.path), "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const toSign = [ALGORITHM, amzDate, scope, sha256Hex(canonical)].join("\n");
  const signature = createHmac("sha256", signingKey(o.secretAccessKey, day, o.region, o.service)).update(toSign, "utf8").digest("hex");
  const { host: _host, ...rest } = signed;
  return { ...rest, authorization: `${ALGORITHM} Credential=${o.accessKeyId}/${scope},SignedHeaders=${signedHeaders},Signature=${signature}` };
}
