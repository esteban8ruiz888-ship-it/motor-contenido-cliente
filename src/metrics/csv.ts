import { readFile } from "node:fs/promises";
import type { PostKind } from "../providers/types.ts";
import type { BadRow, MetricsProvider, OwnPostMetrics } from "./types.ts";

/**
 * CSV format (header required, columns in any order, extra columns ignored):
 *
 *   external_id,url,published_at,kind,duration_s,views,likes,comments,shares,saves,reach,caption
 *
 * - external_id, published_at (ISO 8601) and kind (reel | carousel | image | video) are required.
 * - Numeric cells may be blank (= unknown). Otherwise they must be non-negative numbers.
 * - Fields with commas, quotes or line breaks are wrapped in double quotes; "" is a literal quote.
 */
const REQUIRED = ["external_id", "published_at", "kind"] as const;
const NUMERIC = ["duration_s", "views", "likes", "comments", "shares", "saves", "reach"] as const;
const KINDS: readonly string[] = ["reel", "carousel", "image", "video"];

interface RawRecord {
  line: number;
  cells: string[];
}

/** RFC 4180-style tokenizer. `line` is the physical line where each record starts (1-based). */
function tokenize(text: string): RawRecord[] {
  const records: RawRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let line = 1;
  let startLine = 1;
  let touched = false;

  const endRecord = () => {
    cells.push(cell);
    if (touched || cells.length > 1 || cells[0] !== "") records.push({ line: startLine, cells });
    cells = [];
    cell = "";
    touched = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      touched = true;
    } else if (ch === ",") {
      cells.push(cell);
      cell = "";
      touched = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRecord();
      line++;
      startLine = line;
    } else cell += ch;
  }
  if (cell !== "" || cells.length > 0 || touched) endRecord();
  return records;
}

export interface ParsedMetricsCsv {
  posts: OwnPostMetrics[];
  badRows: BadRow[];
}

export function parseMetricsCsv(text: string): ParsedMetricsCsv {
  const records = tokenize(text.replace(/^﻿/, ""));
  const posts: OwnPostMetrics[] = [];
  const badRows: BadRow[] = [];
  const headerRec = records[0];
  if (!headerRec) return { posts, badRows };

  const index = new Map<string, number>();
  headerRec.cells.forEach((name, i) => {
    const key = name.trim().toLowerCase();
    if (!index.has(key)) index.set(key, i);
  });
  const missing = REQUIRED.filter((c) => !index.has(c));
  if (missing.length > 0) {
    badRows.push({ line: headerRec.line, reason: `faltan columnas obligatorias: ${missing.join(", ")}` });
    return { posts, badRows };
  }
  const cellOf = (rec: RawRecord, col: string): string => {
    const i = index.get(col);
    return i === undefined ? "" : (rec.cells[i] ?? "").trim();
  };

  for (const rec of records.slice(1)) {
    const bad = (reason: string) => badRows.push({ line: rec.line, reason });
    const externalId = cellOf(rec, "external_id");
    if (!externalId) {
      bad("external_id vacío");
      continue;
    }
    const publishedAt = new Date(cellOf(rec, "published_at"));
    if (!cellOf(rec, "published_at") || Number.isNaN(publishedAt.getTime())) {
      bad(`published_at inválido: "${cellOf(rec, "published_at")}"`);
      continue;
    }
    const kind = cellOf(rec, "kind").toLowerCase();
    if (!KINDS.includes(kind)) {
      bad(`kind inválido: "${cellOf(rec, "kind")}" (usar ${KINDS.join(", ")})`);
      continue;
    }

    const nums: Partial<Record<(typeof NUMERIC)[number], number>> = {};
    let error: string | null = null;
    for (const col of NUMERIC) {
      const raw = cellOf(rec, col);
      if (raw === "") continue;
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) {
        error = `${col} inválido: "${raw}"`;
        break;
      }
      nums[col] = n;
    }
    if (error) {
      bad(error);
      continue;
    }

    const post: OwnPostMetrics = {
      externalId,
      url: cellOf(rec, "url"),
      caption: index.has("caption") ? (rec.cells[index.get("caption")!] ?? "") : "",
      publishedAt,
      kind: kind as PostKind,
    };
    if (nums.duration_s !== undefined) post.durationS = nums.duration_s;
    if (nums.views !== undefined) post.views = nums.views;
    if (nums.likes !== undefined) post.likes = nums.likes;
    if (nums.comments !== undefined) post.comments = nums.comments;
    if (nums.shares !== undefined) post.shares = nums.shares;
    if (nums.saves !== undefined) post.saves = nums.saves;
    if (nums.reach !== undefined) post.reach = nums.reach;
    posts.push(post);
  }
  return { posts, badRows };
}

export interface CsvProvider extends MetricsProvider {
  readonly badRows: readonly BadRow[];
}

export function createCsvProvider(path: string): CsvProvider {
  let badRows: readonly BadRow[] = [];
  return {
    name: "csv",
    get badRows() {
      return badRows;
    },
    async fetchOwnPosts({ limit }) {
      let text: string;
      try {
        text = await readFile(path, "utf8");
      } catch {
        throw new Error(`No se pudo leer el archivo CSV "${path}"`);
      }
      const parsed = parseMetricsCsv(text);
      badRows = parsed.badRows;
      return parsed.posts
        .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime())
        .slice(0, limit);
    },
  };
}
