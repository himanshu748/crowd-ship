/**
 * DB helpers for the realtime room event log (room_events).
 */
import type { StateRecord, StoredRoomEvent } from "./realtime";

type DbError = { code?: string | null; message?: string | null } | null;

export interface RoomEventDb {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): Promise<{ data: unknown; error: DbError }>;
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        gt(column: string, value: number): {
          order(
            column: string,
            options: { ascending: boolean },
          ): {
            limit(
              count: number,
            ): Promise<{
              data: Array<{
                id: number | string;
                etag?: string;
                payload: StateRecord;
              }> | null;
              error: DbError;
            }>;
          };
        };
      };
    };
  };
}

/**
 * Publish a state snapshot for a room and return its monotonic event id.
 * The SQL function dedupes against the latest event's etag atomically.
 */
export async function publishRoomEvent(
  db: RoomEventDb,
  roomId: string,
  etag: string,
  state: StateRecord,
): Promise<number | null> {
  try {
    const { data, error } = await db.rpc("publish_room_event", {
      p_room: roomId,
      p_etag: etag,
      p_payload: state,
    });
    if (error || data == null) return null;
    const id = typeof data === "number" ? data : Number(data);
    return Number.isSafeInteger(id) && id >= 0 ? id : null;
  } catch {
    return null;
  }
}

/** Fetch stored room events with id greater than lastId, oldest first. */
export async function fetchRoomEventsAfter(
  db: RoomEventDb,
  roomId: string,
  lastId: number,
  limit = 100,
): Promise<StoredRoomEvent[]> {
  try {
    const { data, error } = await db
      .from("room_events")
      .select("id, etag, payload")
      .eq("room_id", roomId)
      .gt("id", lastId)
      .order("id", { ascending: true })
      .limit(limit);
    if (error || !data) return [];
    return data
      .map((row) => ({
        id: Number(row.id),
        etag: row.etag,
        payload: row.payload,
      }))
      .filter(
        (event) =>
          Number.isSafeInteger(event.id) &&
          event.payload &&
          typeof event.payload === "object",
      );
  } catch {
    return [];
  }
}
