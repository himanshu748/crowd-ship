/**
 * Realtime room state helpers: ETags, state diffs, Server-Sent Events framing
 * and a resumable SSE stream builder. Pure (no DB, no Next imports) so it can
 * be unit tested with fakes.
 */
import { createHash } from "node:crypto";

/** Close the SSE stream after ~55 s so it stays inside Vercel function limits. */
export const SSE_MAX_DURATION_MS = 55_000;
/** How often the SSE route re-checks the room state. */
export const SSE_POLL_INTERVAL_MS = 1_000;
/** Comment keep-alive frame interval. */
export const SSE_KEEPALIVE_MS = 15_000;

/** Top-level keys included in state diffs. */
export const STATE_DIFF_KEYS = [
  "room",
  "live",
  "queue",
  "recent",
  "versions",
  "turns",
  "viewers",
  "nexus_configured",
  "circuit",
] as const;

export type StateRecord = Record<string, unknown>;

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`)
    .join(",")}}`;
}

/** Deterministic hash of a state snapshot, used as the ETag. */
export function stateEtag(state: unknown): string {
  return createHash("sha256").update(stableStringify(state)).digest("hex").slice(0, 32);
}

/** HTTP ETag header value (quoted). */
export function formatEtag(hash: string): string {
  const clean = hash.replace(/^W\//, "").replace(/^"|"$/g, "");
  return `"${clean}"`;
}

function stripWeakAndQuotes(tag: string): string {
  return tag.trim().replace(/^W\//i, "").replace(/^"|"$/g, "");
}

/**
 * True when an If-None-Match header matches the current ETag. Handles weak
 * validators, quoted/unquoted values, comma-separated lists and `*`.
 */
export function isNotModified(
  ifNoneMatch: string | null | undefined,
  etag: string,
): boolean {
  if (!ifNoneMatch) return false;
  const current = stripWeakAndQuotes(etag);
  const candidates = ifNoneMatch.split(",").map((part) => part.trim());
  return candidates.some((candidate) => {
    if (!candidate) return false;
    if (candidate === "*") return true;
    return stripWeakAndQuotes(candidate) === current;
  });
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return stableStringify(a) === stableStringify(b);
}

/**
 * Diff two room state snapshots. Returns only the changed top-level fields
 * (queue, live, recent, turns, ...). When `prev` is null, returns the full
 * state as the changes (initial snapshot).
 */
export function diffRoomState(
  prev: StateRecord | null | undefined,
  next: StateRecord,
): StateRecord {
  if (!prev) return { ...next };
  const diff: StateRecord = {};
  const keys = new Set([
    ...STATE_DIFF_KEYS,
    ...Object.keys(prev),
    ...Object.keys(next),
  ]);
  for (const key of keys) {
    if (!sameValue(prev[key], next[key])) {
      if (key in next) diff[key] = next[key];
    }
  }
  return diff;
}

export function hasChanges(diff: StateRecord): boolean {
  return Object.keys(diff).length > 0;
}

/** Parse a Last-Event-ID header into a non-negative integer event id. */
export function parseLastEventId(header: string | null | undefined): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export type StateStreamEvent = {
  type: "state";
  changes: StateRecord;
  full?: boolean;
};

/** Format one SSE frame. */
export function formatSseEvent(input: {
  id?: number | string | null;
  event?: string;
  data: unknown;
}): string {
  let frame = "";
  if (input.id != null) frame += `id: ${input.id}\n`;
  if (input.event) frame += `event: ${input.event}\n`;
  frame += `data: ${JSON.stringify(input.data)}\n\n`;
  return frame;
}

export function formatSseComment(text: string): string {
  return `: ${text}\n\n`;
}

export type StoredRoomEvent = {
  id: number;
  etag?: string;
  payload: StateRecord;
};

/**
 * Convert stored snapshots into per-event diffs for replay after
 * Last-Event-ID. The first replayed event is sent as a full snapshot.
 */
export function replayEventsToDiffs(
  events: StoredRoomEvent[],
): Array<{ id: number; changes: StateRecord; full: boolean }> {
  let prev: StateRecord | null = null;
  return events.map((event) => {
    const changes = diffRoomState(prev, event.payload);
    const full = prev === null;
    prev = event.payload;
    return { id: event.id, changes, full };
  });
}

export type RoomEventStreamOptions = {
  initialState: StateRecord;
  initialEtag: string;
  lastEventId: number | null;
  replayAfter: (id: number) => Promise<StoredRoomEvent[]>;
  publish: (state: StateRecord, etag: string) => Promise<number | null>;
  loadState: () => Promise<{ state: StateRecord; etag: string } | null>;
  pollIntervalMs?: number;
  keepaliveMs?: number;
  maxDurationMs?: number;
  signal?: AbortSignal;
};

/**
 * Build a resumable Server-Sent Events stream for a room.
 *
 * - Replays stored events after Last-Event-ID, then sends the current state if
 *   it changed.
 * - Polls for state changes, publishing each distinct snapshot once and
 *   pushing only the changed fields as a diff.
 * - Sends keep-alive comments and closes after `maxDurationMs` (default 55 s)
 *   so the client reconnects cleanly within Vercel function limits.
 */
export function buildRoomEventStream(
  options: RoomEventStreamOptions,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const pollIntervalMs = options.pollIntervalMs ?? SSE_POLL_INTERVAL_MS;
  const keepaliveMs = options.keepaliveMs ?? SSE_KEEPALIVE_MS;
  const maxDurationMs = options.maxDurationMs ?? SSE_MAX_DURATION_MS;

  let closed = false;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let polling = false;

  const cleanup = () => {
    if (pollTimer) clearInterval(pollTimer);
    if (keepaliveTimer) clearInterval(keepaliveTimer);
    if (closeTimer) clearTimeout(closeTimer);
    pollTimer = null;
    keepaliveTimer = null;
    closeTimer = null;
    options.signal?.removeEventListener("abort", close);
  };

  const close = () => {
    if (closed) return;
    closed = true;
    cleanup();
    try {
      controllerRef?.close();
    } catch {
      // Already closed / cancelled.
    }
  };

  const enqueue = (chunk: string) => {
    if (closed || !controllerRef) return;
    try {
      controllerRef.enqueue(encoder.encode(chunk));
    } catch {
      closed = true;
      cleanup();
    }
  };

  const sendStateEvent = (id: number, changes: StateRecord, full: boolean) => {
    const data: StateStreamEvent = { type: "state", changes };
    if (full) data.full = true;
    enqueue(formatSseEvent({ id, event: "state", data }));
  };

  const start = async () => {
    let lastId = options.lastEventId;
    let lastState: StateRecord | null = null;
    let lastEtag: string | null = null;

    // Resume: replay anything the client missed.
    if (lastId != null) {
      try {
        const stored = await options.replayAfter(lastId);
        for (const diff of replayEventsToDiffs(stored)) {
          sendStateEvent(diff.id, diff.changes, diff.full);
          lastId = diff.id;
          const source = stored.find((event) => event.id === diff.id);
          if (source) {
            lastState = source.payload;
            lastEtag = source.etag ?? stateEtag(source.payload);
          }
        }
      } catch {
        // Replay is best effort; the current snapshot below resyncs the client.
      }
    }

    if (closed) return;

    const sendIfChanged = async (
      state: StateRecord,
      etag: string,
    ): Promise<void> => {
      if (lastEtag === etag) return;
      const changes = diffRoomState(lastState, state);
      if (lastState !== null && !hasChanges(changes)) {
        lastEtag = etag;
        return;
      }
      const id = await options.publish(state, etag);
      if (id == null) return;
      sendStateEvent(id, changes, lastState === null);
      lastId = id;
      lastState = state;
      lastEtag = etag;
    };

    // Send the current state if it differs from what the client has.
    if (lastEtag === null || lastEtag !== options.initialEtag) {
      await sendIfChanged(options.initialState, options.initialEtag);
    } else if (lastId != null) {
      // Already current after replay; remember the snapshot for future diffs.
      lastState = options.initialState;
    }

    if (closed) return;

    pollTimer = setInterval(() => {
      if (closed || polling) return;
      polling = true;
      void (async () => {
        try {
          const latest = await options.loadState();
          if (!latest || closed) return;
          if (latest.etag !== lastEtag) {
            await sendIfChanged(latest.state, latest.etag);
          }
        } catch {
          // Transient DB error: keep the stream open and try again next tick.
        } finally {
          polling = false;
        }
      })();
    }, pollIntervalMs);

    keepaliveTimer = setInterval(() => {
      enqueue(formatSseComment("keepalive"));
    }, keepaliveMs);

    closeTimer = setTimeout(() => {
      // Tell the client to reconnect; EventSource sends Last-Event-ID.
      enqueue("retry: 1000\n\n");
      close();
    }, maxDurationMs);
  };

  options.signal?.addEventListener("abort", close, { once: true });

  return new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      void start();
    },
    cancel() {
      closed = true;
      cleanup();
    },
  });
}
