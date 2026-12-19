import { describe, expect, it } from "vitest";
import {
  acquireShipLock,
  isStaleShip,
  resetStaleShips,
  STALE_SHIP_MS,
  staleShipFilter,
  type ShipLockDb,
  type StaleShipDb,
} from "../lib/ship-state";

type FakeFeature = {
  id: string;
  room_id: string;
  title: string;
  raw_text: string;
  status: string;
  reason: string | null;
  shipping_at: string | null;
};

type FakeError = { code?: string; message?: string } | null;

/**
 * In-memory fake of the Supabase query chains used by ship-state. It enforces
 * the same rules as Postgres: the partial unique index on (room_id) where
 * status = 'shipping' raises 23505, and `or` supports the stale timestamp
 * filter emitted by staleShipFilter().
 */
class FakeDb {
  rows: FakeFeature[];
  forcedError: FakeError = null;

  constructor(rows: Partial<FakeFeature>[]) {
    this.rows = rows.map((row, i) => ({
      id: row.id ?? `f${i + 1}`,
      room_id: row.room_id ?? "room-1",
      title: row.title ?? `Feature ${i + 1}`,
      raw_text: row.raw_text ?? `do thing ${i + 1}`,
      status: row.status ?? "queued",
      reason: row.reason ?? null,
      shipping_at: row.shipping_at ?? null,
    }));
  }

  from() {
    const rows = this.rows;
    const forcedError = () => this.forcedError;
    let values: Record<string, unknown> = {};
    const filters: Array<(row: FakeFeature) => boolean> = [];
    let orFilter: string | null = null;

    const matchesOr = (row: FakeFeature, filter: string): boolean => {
      return filter.split(",").some((clause) => {
        const lt = /^shipping_at\.lt\.(.+)$/.exec(clause);
        if (lt) {
          return row.shipping_at !== null && row.shipping_at < lt[1];
        }
        if (clause === "shipping_at.is.null") return row.shipping_at === null;
        throw new Error(`Unsupported fake filter clause: ${clause}`);
      });
    };

    const matches = (): FakeFeature[] =>
      rows.filter(
        (row) =>
          filters.every((f) => f(row)) &&
          (orFilter === null || matchesOr(row, orFilter)),
      );

    const builder = {
      update(next: Record<string, unknown>) {
        values = next;
        return builder;
      },
      eq(column: string, value: string) {
        filters.push((row) => row[column as keyof FakeFeature] === value);
        return builder;
      },
      or(filter: string) {
        orFilter = filter;
        return builder;
      },
      select() {
        return builder;
      },
      async maybeSingle(): Promise<{
        data: { id: string; title: string; raw_text: string } | null;
        error: FakeError;
      }> {
        if (forcedError()) return { data: null, error: forcedError() };
        const matched = matches();
        if (matched.length === 0) return { data: null, error: null };
        const row = matched[0];
        if (
          values.status === "shipping" &&
          rows.some(
            (other) =>
              other.id !== row.id &&
              other.room_id === row.room_id &&
              other.status === "shipping",
          )
        ) {
          return {
            data: null,
            error: { code: "23505", message: "duplicate key value" },
          };
        }
        Object.assign(row, values);
        return {
          data: { id: row.id, title: row.title, raw_text: row.raw_text },
          error: null,
        };
      },
      then<TResult1 = { data: { id: string }[] | null; error: FakeError }>(
        onFulfilled?: (value: {
          data: { id: string }[] | null;
          error: FakeError;
        }) => TResult1 | PromiseLike<TResult1>,
        onRejected?: (reason: unknown) => unknown,
      ): Promise<TResult1 | unknown> {
        const resolve = () => {
          if (forcedError()) {
            return { data: null, error: forcedError() };
          }
          const matched = matches();
          for (const row of matched) Object.assign(row, values);
          return { data: matched.map((row) => ({ id: row.id })), error: null };
        };
        return Promise.resolve(resolve()).then(onFulfilled, onRejected);
      },
    };

    return builder;
  }
}

describe("acquireShipLock", () => {
  it("locks one queued feature and marks it shipping with a timestamp", async () => {
    const db = new FakeDb([{ id: "a", status: "queued" }]);
    const nowMs = Date.parse("2026-12-19T12:00:00.000Z");
    const result = await acquireShipLock(db as unknown as ShipLockDb, {
      roomId: "room-1",
      featureId: "a",
      nowMs,
    });
    expect(result).toEqual({
      ok: true,
      feature: { id: "a", title: "Feature 1", raw_text: "do thing 1" },
    });
    expect(db.rows[0].status).toBe("shipping");
    expect(db.rows[0].shipping_at).toBe("2026-12-19T12:00:00.000Z");
    expect(db.rows[0].reason).toBeNull();
  });

  it("two hosts pressing Ship at once: only one feature can start shipping", async () => {
    const db = new FakeDb([
      { id: "a", status: "queued" },
      { id: "b", status: "queued" },
    ]);
    const lockDb = db as unknown as ShipLockDb;

    const [first, second] = await Promise.all([
      acquireShipLock(lockDb, { roomId: "room-1", featureId: "a" }),
      acquireShipLock(lockDb, { roomId: "room-1", featureId: "b" }),
    ]);

    const results = [first, second];
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.reason === "conflict")).toHaveLength(1);
    expect(db.rows.filter((r) => r.status === "shipping")).toHaveLength(1);
  });

  it("a second lock on the same feature conflicts (status is no longer queued)", async () => {
    const db = new FakeDb([{ id: "a", status: "queued" }]);
    const lockDb = db as unknown as ShipLockDb;
    const [first, second] = await Promise.all([
      acquireShipLock(lockDb, { roomId: "room-1", featureId: "a" }),
      acquireShipLock(lockDb, { roomId: "room-1", featureId: "a" }),
    ]);
    expect(first.ok).toBe(true);
    expect(second).toEqual({ ok: false, reason: "conflict" });
    expect(db.rows[0].status).toBe("shipping");
  });

  it("another room can ship independently", async () => {
    const db = new FakeDb([
      { id: "a", room_id: "room-1", status: "queued" },
      { id: "b", room_id: "room-2", status: "queued" },
    ]);
    const lockDb = db as unknown as ShipLockDb;
    const [first, second] = await Promise.all([
      acquireShipLock(lockDb, { roomId: "room-1", featureId: "a" }),
      acquireShipLock(lockDb, { roomId: "room-2", featureId: "b" }),
    ]);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(db.rows.filter((r) => r.status === "shipping")).toHaveLength(2);
  });

  it("reports a non-constraint DB error as error", async () => {
    const db = new FakeDb([{ id: "a", status: "queued" }]);
    db.forcedError = { code: "08006", message: "connection failure" };
    const result = await acquireShipLock(db as unknown as ShipLockDb, {
      roomId: "room-1",
      featureId: "a",
    });
    expect(result).toEqual({ ok: false, reason: "error" });
  });
});

describe("stale ship reset", () => {
  const nowMs = Date.parse("2026-12-19T12:00:00.000Z");
  const iso = (offsetMs: number) => new Date(nowMs - offsetMs).toISOString();

  it("isStaleShip treats > 3 min as stale and <= 3 min as active", () => {
    expect(isStaleShip(iso(STALE_SHIP_MS), nowMs)).toBe(false);
    expect(isStaleShip(iso(STALE_SHIP_MS + 1), nowMs)).toBe(true);
    expect(isStaleShip(iso(60_000), nowMs)).toBe(false);
    expect(isStaleShip(null, nowMs)).toBe(true);
    expect(isStaleShip("not-a-date", nowMs)).toBe(true);
  });

  it("builds a PostgREST or filter for old or missing shipping_at", () => {
    const cutoff = new Date(nowMs - STALE_SHIP_MS).toISOString();
    expect(staleShipFilter(nowMs)).toBe(
      `shipping_at.lt.${cutoff},shipping_at.is.null`,
    );
  });

  it("resets shipping features older than 3 minutes back to queued", async () => {
    const db = new FakeDb([
      {
        id: "stale",
        status: "shipping",
        shipping_at: iso(STALE_SHIP_MS + 30_000),
        reason: "old",
      },
      {
        id: "fresh",
        status: "shipping",
        shipping_at: iso(60_000),
      },
      {
        id: "boundary",
        status: "shipping",
        shipping_at: iso(STALE_SHIP_MS),
      },
      {
        id: "null-time",
        status: "shipping",
        shipping_at: null,
      },
      {
        id: "queued",
        status: "queued",
        shipping_at: iso(STALE_SHIP_MS * 2),
      },
      {
        id: "other-room",
        room_id: "room-2",
        status: "shipping",
        shipping_at: iso(STALE_SHIP_MS + 30_000),
      },
    ]);

    const result = await resetStaleShips(
      db as unknown as StaleShipDb,
      "room-1",
      nowMs,
    );

    expect(result.ok).toBe(true);
    expect(result.resetIds.sort()).toEqual(["null-time", "stale"]);

    const byId = Object.fromEntries(db.rows.map((r) => [r.id, r]));
    expect(byId.stale.status).toBe("queued");
    expect(byId.stale.shipping_at).toBeNull();
    expect(byId.stale.reason).toBeNull();
    expect(byId["null-time"].status).toBe("queued");
    expect(byId["null-time"].shipping_at).toBeNull();

    // Active ship, exactly-at-boundary ship, already queued and other room
    // rows are left alone.
    expect(byId.fresh.status).toBe("shipping");
    expect(byId.fresh.shipping_at).toBe(iso(60_000));
    expect(byId.boundary.status).toBe("shipping");
    expect(byId.queued.status).toBe("queued");
    expect(byId.queued.shipping_at).toBe(iso(STALE_SHIP_MS * 2));
    expect(byId["other-room"].status).toBe("shipping");
  });

  it("is a no-op when nothing is stale", async () => {
    const db = new FakeDb([
      { id: "fresh", status: "shipping", shipping_at: iso(30_000) },
      { id: "queued", status: "queued" },
    ]);
    const result = await resetStaleShips(
      db as unknown as StaleShipDb,
      "room-1",
      nowMs,
    );
    expect(result).toEqual({ ok: true, resetIds: [] });
    expect(db.rows[0].status).toBe("shipping");
  });

  it("reports failure without throwing when the DB errors", async () => {
    const db = new FakeDb([
      { id: "stale", status: "shipping", shipping_at: iso(STALE_SHIP_MS + 1) },
    ]);
    db.forcedError = { message: "db down" };
    const result = await resetStaleShips(
      db as unknown as StaleShipDb,
      "room-1",
      nowMs,
    );
    expect(result).toEqual({ ok: false, resetIds: [] });
    expect(db.rows[0].status).toBe("shipping");
  });
});
