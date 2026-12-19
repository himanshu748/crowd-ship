import { describe, expect, it } from "vitest";
import {
  buildRoomEventStream,
  diffRoomState,
  formatEtag,
  formatSseEvent,
  hasChanges,
  isNotModified,
  parseLastEventId,
  replayEventsToDiffs,
  SSE_MAX_DURATION_MS,
  stateEtag,
  type StateRecord,
  type StoredRoomEvent,
} from "../lib/realtime";
import {
  fetchRoomEventsAfter,
  publishRoomEvent,
  type RoomEventDb,
} from "../lib/room-events";

const baseState = (): StateRecord => ({
  room: { code: "ABCDE", title: "Demo", auto_ship: false, live_version: 0 },
  live: { n: 0, html: "<!doctype html><html></html>" },
  queue: [{ id: "f1", votes: 1 }],
  recent: [],
  versions: [{ n: 0, status: "live" }],
  turns: [],
  viewers: 2,
  nexus_configured: true,
  circuit: { open: false, open_until: null, consecutive_failures: 0 },
});

async function readAll(
  stream: ReadableStream<Uint8Array>,
  timeoutMs = 2000,
): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("stream read timed out");
    const result = await Promise.race([
      reader.read(),
      new Promise<{ done: true; value: undefined }>((resolve) =>
        setTimeout(() => resolve({ done: true, value: undefined }), remaining),
      ),
    ]);
    if (result.done) break;
    text += decoder.decode(result.value, { stream: true });
  }
  return text;
}

function parseFrames(text: string): Array<{
  id: number | null;
  event: string | null;
  data: unknown;
}> {
  return text
    .split("\n\n")
    .filter(
      (frame) =>
        frame.trim() &&
        !frame.trim().startsWith(":") &&
        frame.split("\n").some((line) => line.startsWith("data: ")),
    )
    .map((frame) => {
      const lines = frame.split("\n");
      const idLine = lines.find((l) => l.startsWith("id: "));
      const eventLine = lines.find((l) => l.startsWith("event: "));
      const dataLine = lines.find((l) => l.startsWith("data: "));
      return {
        id: idLine ? Number(idLine.slice(4)) : null,
        event: eventLine ? eventLine.slice(7) : null,
        data: dataLine ? JSON.parse(dataLine.slice(6)) : null,
      };
    });
}

describe("stateEtag", () => {
  it("is deterministic regardless of object key order", () => {
    const a = { room: { code: "ABCDE", title: "Demo" }, viewers: 1 };
    const b = { viewers: 1, room: { title: "Demo", code: "ABCDE" } };
    expect(stateEtag(a)).toBe(stateEtag(b));
  });

  it("changes when state changes", () => {
    const a = baseState();
    const b = { ...baseState(), viewers: 3 };
    expect(stateEtag(a)).not.toBe(stateEtag(b));
  });
});

describe("ETag matching", () => {
  it("formats a quoted ETag", () => {
    expect(formatEtag("abc123")).toBe('"abc123"');
    expect(formatEtag('"abc123"')).toBe('"abc123"');
  });

  it("matches exact, weak, list and wildcard If-None-Match headers", () => {
    const etag = formatEtag("abc123");
    expect(isNotModified(etag, etag)).toBe(true);
    expect(isNotModified(`W/${etag}`, etag)).toBe(true);
    expect(isNotModified(`"other", ${etag}`, etag)).toBe(true);
    expect(isNotModified("*", etag)).toBe(true);
    expect(isNotModified('"other"', etag)).toBe(false);
    expect(isNotModified(null, etag)).toBe(false);
    expect(isNotModified("", etag)).toBe(false);
  });
});

describe("diffRoomState", () => {
  it("returns the full state when there is no previous snapshot", () => {
    const next = baseState();
    expect(diffRoomState(null, next)).toEqual(next);
  });

  it("returns only changed fields (queue, live, recent, turns, ...)", () => {
    const prev = baseState();
    const next: StateRecord = {
      ...prev,
      live: { n: 1, html: "<!doctype html><html>new</html>" },
      queue: [{ id: "f2", votes: 4 }],
      recent: [{ id: "f1", status: "shipped" }],
      turns: [{ id: "t1", kind: "build" }],
    };
    const diff = diffRoomState(prev, next);
    expect(Object.keys(diff).sort()).toEqual(["live", "queue", "recent", "turns"]);
    expect(hasChanges(diff)).toBe(true);
  });

  it("returns an empty diff when nothing changed", () => {
    const prev = baseState();
    const diff = diffRoomState(prev, baseState());
    expect(diff).toEqual({});
    expect(hasChanges(diff)).toBe(false);
  });
});

describe("SSE framing and Last-Event-ID", () => {
  it("parses valid and invalid Last-Event-ID headers", () => {
    expect(parseLastEventId("42")).toBe(42);
    expect(parseLastEventId("0")).toBe(0);
    expect(parseLastEventId(" 7 ")).toBe(7);
    expect(parseLastEventId("-1")).toBeNull();
    expect(parseLastEventId("abc")).toBeNull();
    expect(parseLastEventId("")).toBeNull();
    expect(parseLastEventId(null)).toBeNull();
  });

  it("formats frames with an id, event name and JSON data", () => {
    const frame = formatSseEvent({
      id: 9,
      event: "state",
      data: { type: "state", changes: { viewers: 2 } },
    });
    expect(frame).toBe(
      'id: 9\nevent: state\ndata: {"type":"state","changes":{"viewers":2}}\n\n',
    );
  });

  it("replays stored snapshots as diffs with the first event full", () => {
    const one = baseState();
    const two = { ...baseState(), viewers: 5 };
    const events: StoredRoomEvent[] = [
      { id: 10, payload: one },
      { id: 11, payload: two },
    ];
    const diffs = replayEventsToDiffs(events);
    expect(diffs).toHaveLength(2);
    expect(diffs[0]).toMatchObject({ id: 10, full: true });
    expect(diffs[0].changes).toEqual(one);
    expect(diffs[1]).toMatchObject({ id: 11, full: false });
    expect(diffs[1].changes).toEqual({ viewers: 5 });
  });

  it("uses a 55 s stream lifetime to stay inside Vercel limits", () => {
    expect(SSE_MAX_DURATION_MS).toBe(55_000);
  });
});

describe("buildRoomEventStream", () => {
  it("sends an initial full snapshot with a monotonic id and then diffs", async () => {
    const initial = baseState();
    const initialEtag = stateEtag(initial);
    const changed = { ...baseState(), queue: [{ id: "f9", votes: 9 }] };
    const changedEtag = stateEtag(changed);

    let published = 0;
    let polls = 0;
    const stream = buildRoomEventStream({
      initialState: initial,
      initialEtag,
      lastEventId: null,
      replayAfter: async () => [],
      publish: async () => ++published,
      loadState: async () => {
        polls += 1;
        return polls >= 1 ? { state: changed, etag: changedEtag } : null;
      },
      pollIntervalMs: 5,
      keepaliveMs: 1000,
      maxDurationMs: 35,
    });

    const text = await readAll(stream);
    const frames = parseFrames(text);
    expect(frames.length).toBeGreaterThanOrEqual(2);
    expect(frames[0].id).toBe(1);
    expect(frames[0].event).toBe("state");
    expect(frames[0].data).toMatchObject({ type: "state", full: true });
    expect(frames[1].id).toBe(2);
    expect(frames[1].data).toEqual({
      type: "state",
      changes: { queue: [{ id: "f9", votes: 9 }] },
    });
    // Event ids are strictly increasing.
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i].id!).toBeGreaterThan(frames[i - 1].id!);
    }
  });

  it("resumes from Last-Event-ID by replaying missed stored events", async () => {
    const storedState = baseState();
    const storedEtag = stateEtag(storedState);
    const replayCalls: number[] = [];
    let published = 0;

    const stream = buildRoomEventStream({
      initialState: storedState,
      initialEtag: storedEtag,
      lastEventId: 41,
      replayAfter: async (id) => {
        replayCalls.push(id);
        return [{ id: 42, etag: storedEtag, payload: storedState }];
      },
      publish: async () => ++published,
      loadState: async () => null,
      pollIntervalMs: 50,
      keepaliveMs: 1000,
      maxDurationMs: 25,
    });

    const frames = parseFrames(await readAll(stream));
    expect(replayCalls).toEqual([41]);
    expect(published).toBe(0);
    expect(frames).toHaveLength(1);
    expect(frames[0].id).toBe(42);
    expect(frames[0].data).toMatchObject({ type: "state", full: true });
  });

  it("sends a full snapshot when the client has no matching replay", async () => {
    const initial = baseState();
    let published = 0;
    const stream = buildRoomEventStream({
      initialState: initial,
      initialEtag: stateEtag(initial),
      lastEventId: 99,
      replayAfter: async () => [],
      publish: async () => ++published,
      loadState: async () => null,
      pollIntervalMs: 50,
      keepaliveMs: 1000,
      maxDurationMs: 20,
    });
    const frames = parseFrames(await readAll(stream));
    expect(published).toBe(1);
    expect(frames[0].data).toMatchObject({ type: "state", full: true });
  });
});

describe("room event DB helpers", () => {
  it("publishes an event through the RPC and parses the returned id", async () => {
    const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const db: RoomEventDb = {
      async rpc(fn, args) {
        calls.push({ fn, args });
        return { data: "17", error: null };
      },
      from() {
        throw new Error("not used");
      },
    };
    const id = await publishRoomEvent(db, "room-1", "etag-1", baseState());
    expect(id).toBe(17);
    expect(calls[0].fn).toBe("publish_room_event");
    expect(calls[0].args).toMatchObject({
      p_room: "room-1",
      p_etag: "etag-1",
    });
  });

  it("returns null when publishing fails", async () => {
    const db: RoomEventDb = {
      async rpc() {
        return { data: null, error: { message: "boom" } };
      },
      from() {
        throw new Error("not used");
      },
    };
    expect(await publishRoomEvent(db, "room-1", "etag-1", baseState())).toBeNull();
  });

  it("fetches stored events after an id, oldest first", async () => {
    let captured: { column?: string; value?: number } = {};
    const db: RoomEventDb = {
      async rpc() {
        return { data: null, error: null };
      },
      from() {
        return {
          select() {
            return {
              eq() {
                return {
                  gt(column, value) {
                    captured = { column, value };
                    return {
                      order() {
                        return {
                          async limit() {
                            return {
                              data: [
                                { id: "12", etag: "e12", payload: baseState() },
                              ],
                              error: null,
                            };
                          },
                        };
                      },
                    };
                  },
                };
              },
            };
          },
        };
      },
    };
    const events = await fetchRoomEventsAfter(db, "room-1", 11);
    expect(captured).toEqual({ column: "id", value: 11 });
    expect(events).toHaveLength(1);
    expect(events[0].id).toBe(12);
  });
});
