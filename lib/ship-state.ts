/**
 * Ship lock and stale-ship recovery helpers.
 *
 * Kept free of `server-only` and DB imports so the logic can be unit tested
 * with an in-memory fake that enforces the same partial unique index and
 * timestamp filters as Postgres.
 */

/** A ship that has been "shipping" for more than this is considered crashed. */
export const STALE_SHIP_MS = 3 * 60 * 1000;

export type ShipFeatureRow = {
  id: string;
  title: string;
  raw_text: string;
};

type DbError = { code?: string | null; message?: string | null } | null;

export interface ShipLockDb {
  from(table: string): {
    update(values: {
      status: string;
      reason: null;
      shipping_at: string;
    }): {
      eq(column: string, value: string): {
        eq(column: string, value: string): {
          eq(column: string, value: string): {
            select(columns: string): {
              maybeSingle(): Promise<{
                data: ShipFeatureRow | null;
                error: DbError;
              }>;
            };
          };
        };
      };
    };
  };
}

export type ShipLockResult =
  | { ok: true; feature: ShipFeatureRow }
  | { ok: false; reason: "conflict" | "error" };

/**
 * Atomically move one queued feature to shipping.
 *
 * The conditional update only matches status 'queued', and the partial unique
 * index `features_one_shipping_per_room_idx` rejects a second shipping row in
 * the same room with 23505. Both races come back as "conflict" (409).
 */
export async function acquireShipLock(
  db: ShipLockDb,
  input: { roomId: string; featureId: string; nowMs?: number },
): Promise<ShipLockResult> {
  const shippingAt = new Date(input.nowMs ?? Date.now()).toISOString();
  const { data, error } = await db
    .from("features")
    .update({ status: "shipping", reason: null, shipping_at: shippingAt })
    .eq("id", input.featureId)
    .eq("room_id", input.roomId)
    .eq("status", "queued")
    .select("id, title, raw_text")
    .maybeSingle();

  if (error) {
    // 23505 = unique_violation from the one-shipping-per-room partial index.
    if (error.code === "23505") return { ok: false, reason: "conflict" };
    return { ok: false, reason: "error" };
  }
  if (!data) return { ok: false, reason: "conflict" };
  return { ok: true, feature: data };
}

export interface StaleShipDb {
  from(table: string): {
    update(values: {
      status: string;
      shipping_at: null;
      reason: null;
    }): {
      eq(column: string, value: string): {
        eq(column: string, value: string): {
          or(filter: string): {
            select(
              columns: string,
            ): Promise<{ data: { id: string }[] | null; error: DbError }>;
          };
        };
      };
    };
  };
}

/** True when a shipping timestamp is missing, unparsable, or older than 3 min. */
export function isStaleShip(
  shippingAt: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!shippingAt) return true;
  const started = Date.parse(shippingAt);
  if (Number.isNaN(started)) return true;
  return nowMs - started > STALE_SHIP_MS;
}

/** PostgREST `or` filter matching stale shipping rows in a room. */
export function staleShipFilter(nowMs: number = Date.now()): string {
  const cutoff = new Date(nowMs - STALE_SHIP_MS).toISOString();
  return `shipping_at.lt.${cutoff},shipping_at.is.null`;
}

/**
 * Reset features stuck in 'shipping' for more than 3 minutes back to 'queued'
 * (called by the state poll). Returns the ids that were reset.
 */
export async function resetStaleShips(
  db: StaleShipDb,
  roomId: string,
  nowMs: number = Date.now(),
): Promise<{ ok: boolean; resetIds: string[] }> {
  const { data, error } = await db
    .from("features")
    .update({ status: "queued", shipping_at: null, reason: null })
    .eq("room_id", roomId)
    .eq("status", "shipping")
    .or(staleShipFilter(nowMs))
    .select("id");

  if (error) return { ok: false, resetIds: [] };
  return { ok: true, resetIds: (data ?? []).map((row) => row.id) };
}
