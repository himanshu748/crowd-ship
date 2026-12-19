import { jsonError, withApiErrors } from "@/lib/api";
import { getDb } from "@/lib/db";
import {
  buildRoomEventStream,
  parseLastEventId,
  type StateRecord,
} from "@/lib/realtime";
import { fetchRoomEventsAfter, publishRoomEvent } from "@/lib/room-events";
import { loadRoomState, parseVoterQuery } from "@/lib/room-state";
import { parseRoomCode } from "@/lib/validation";

export const dynamic = "force-dynamic";
// Stay inside the Vercel function limit: the stream closes itself after 55 s
// and the client reconnects with Last-Event-ID.
export const maxDuration = 60;
export const runtime = "nodejs";

/**
 * GET /api/rooms/[code]/events — Server-Sent Events stream of room state diffs.
 *
 * Frames use `id: <monotonic event id>` and `event: state` with
 * `{type:"state", changes:{...}, full?:true}`. Reconnects send
 * `Last-Event-ID` and receive any missed events replayed as diffs.
 */
export const GET = withApiErrors(
  async (
    request: Request,
    { params }: { params: Promise<{ code: string }> },
  ) => {
    const { code: rawCode } = await params;
    const code = parseRoomCode(rawCode);
    if (!code) return jsonError("Invalid room code", 400);

    const db = getDb();
    const voterId = parseVoterQuery(
      new URL(request.url).searchParams.get("voter"),
    );

    const initial = await loadRoomState(db, code, { voterId });
    if (!initial.ok) {
      return jsonError(initial.error, initial.status);
    }

    const lastEventId = parseLastEventId(request.headers.get("last-event-id"));

    const stream = buildRoomEventStream({
      initialState: initial.state as unknown as StateRecord,
      initialEtag: initial.etag,
      lastEventId,
      replayAfter: (id) =>
        fetchRoomEventsAfter(db as unknown as Parameters<typeof fetchRoomEventsAfter>[0], initial.roomId, id),
      publish: (state, etag) =>
        publishRoomEvent(
          db as unknown as Parameters<typeof publishRoomEvent>[0],
          initial.roomId,
          etag,
          state,
        ),
      loadState: async () => {
        const latest = await loadRoomState(db, code, { voterId });
        if (!latest.ok) return null;
        return {
          state: latest.state as unknown as StateRecord,
          etag: latest.etag,
        };
      },
      signal: request.signal,
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  },
);
