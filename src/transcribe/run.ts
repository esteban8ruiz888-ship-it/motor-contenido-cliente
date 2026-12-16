import type { Client } from "@libsql/client";
import { listOutliersToTranscribe, resetOutlierLabels, setPostTranscript } from "../db/repo.ts";
import type { Transcriber } from "./types.ts";

export interface TranscribeSummary {
  considered: number;
  transcribed: number;
  failed: { postId: string; reason: string }[];
}

/**
 * Transcribes the strongest competitor outliers that have a video url and no transcript yet.
 * A transcript changes what the classifier sees, so an outlier that was already labelled is reset
 * and gets labelled again on the next classify run. One failure never stops the others.
 */
export async function transcribeOutliers(opts: {
  db: Client;
  transcriber: Transcriber;
  /** Injected clock; kept for symmetry with the other jobs (nothing here is time-dependent). */
  now: Date;
  limit?: number;
  maxSeconds?: number;
}): Promise<TranscribeSummary> {
  const { db, transcriber, limit = 5, maxSeconds = 90 } = opts;
  const items = await listOutliersToTranscribe(db, limit);
  const summary: TranscribeSummary = { considered: items.length, transcribed: 0, failed: [] };
  for (const item of items) {
    try {
      const text = await transcriber.transcribe({ videoUrl: item.videoUrl, maxSeconds });
      await setPostTranscript(db, item.postId, text);
      await resetOutlierLabels(db, item.postId);
      summary.transcribed++;
    } catch (err) {
      summary.failed.push({ postId: item.postId, reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return summary;
}
