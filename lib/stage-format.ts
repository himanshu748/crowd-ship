/** Pure formatting and selection helpers for the stage screen. */

export type ReceiptTurn = {
  id?: string;
  kind: string;
  model: string | null;
  latency_ms: number | null;
  output_tokens: number | null;
  tps: number | string | null;
  ok?: boolean;
  feature_id?: string | null;
  version_n?: number | null;
  created_at?: string;
};

export type ReceiptVersion = {
  n: number;
  feature_id: string | null;
};

/**
 * Pick the turns that belong to one shipped version: every turn recorded
 * against that version number, plus the turns tied to the feature (gate, and
 * repair turns recorded against a superseded candidate version).
 */
export function pickReceiptTurns<T extends ReceiptTurn>(
  turns: T[],
  version: ReceiptVersion | null,
): T[] {
  if (!version) return [];
  const seen = new Set<string>();
  const picked: T[] = [];
  for (const turn of turns) {
    const byVersion = turn.version_n === version.n;
    const byFeature =
      version.feature_id != null && turn.feature_id === version.feature_id;
    if (!byVersion && !byFeature) continue;
    if (turn.id) {
      if (seen.has(turn.id)) continue;
      seen.add(turn.id);
    }
    picked.push(turn);
  }
  return picked.sort((a, b) => {
    const at = a.created_at ?? "";
    const bt = b.created_at ?? "";
    return at.localeCompare(bt);
  });
}

/** Seconds from a feature being suggested to its version going live. */
export function ideaToLiveSeconds(
  featureCreatedAt: string | null | undefined,
  versionCreatedAt: string | null | undefined,
): number | null {
  if (!featureCreatedAt || !versionCreatedAt) return null;
  const start = Date.parse(featureCreatedAt);
  const end = Date.parse(versionCreatedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const seconds = (end - start) / 1000;
  if (seconds < 0) return null;
  return seconds;
}

function parseTimestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Seconds from the ship starting to the candidate being promoted live.
 * The start is the earliest of the first plan turn and the ship request time
 * (whichever the data has); the end is the promotion time, falling back to the
 * candidate version's creation time for older rows.
 */
export function shipToLiveSeconds(input: {
  shipStartedAt?: string | null;
  firstPlanTurnAt?: string | null;
  promotedAt?: string | null;
  versionCreatedAt?: string | null;
}): number | null {
  const starts = [
    parseTimestamp(input.firstPlanTurnAt),
    parseTimestamp(input.shipStartedAt),
  ].filter((value): value is number => value != null);
  if (starts.length === 0) return null;
  const start = Math.min(...starts);
  const end =
    parseTimestamp(input.promotedAt) ?? parseTimestamp(input.versionCreatedAt);
  if (end == null) return null;
  const seconds = (end - start) / 1000;
  if (seconds < 0) return null;
  return seconds;
}

/** "8.4s" under a minute, "1m 12s" above. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "·";
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

/** One decimal place for a tok/s number; dot when unknown. */
export function formatTps(tps: number | string | null | undefined): string {
  if (tps == null) return "·";
  const value = typeof tps === "string" ? Number(tps) : tps;
  if (!Number.isFinite(value) || value <= 0) return "·";
  return value.toFixed(1);
}

/** Latency in ms, or dot when unknown. */
export function formatLatency(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "·";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

/** Vote bar width as a percentage, 0 when there are no votes at all. */
export function voteBarPct(votes: number, maxVotes: number): number {
  if (!Number.isFinite(votes) || votes <= 0) return 0;
  if (!Number.isFinite(maxVotes) || maxVotes <= 0) return 0;
  const pct = Math.round((votes / maxVotes) * 100);
  return Math.min(100, Math.max(6, pct));
}

/** Rough token count for streamed characters (same heuristic as lib/nexus). */
export function estimateTokensFromChars(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 0;
  return Math.max(1, Math.ceil(chars / 4));
}

/**
 * Live tokens/sec for the code stream. Needs at least 400 ms of stream before
 * it reports a number, so the first few tokens don't flash an absurd rate.
 */
export function computeLiveTps(
  tokens: number,
  firstTokenAtMs: number | null,
  lastTokenAtMs: number | null,
): number | null {
  if (
    tokens <= 0 ||
    firstTokenAtMs == null ||
    lastTokenAtMs == null ||
    firstTokenAtMs <= 0
  ) {
    return null;
  }
  const spanMs = lastTokenAtMs - firstTokenAtMs;
  if (spanMs < 400) return null;
  return Math.round((tokens / (spanMs / 1000)) * 10) / 10;
}
