import { describe, expect, it } from "vitest";
import {
  CIRCUIT_FAILURE_THRESHOLD,
  CIRCUIT_OPEN_MS,
  circuitStateFromRow,
  closedCircuit,
  getCircuitState,
  nextCircuitAfterFailure,
  nextCircuitAfterSuccess,
  recordNexusFailure,
  recordNexusSuccess,
  type CircuitDb,
  type CircuitRow,
} from "../lib/circuit";

type StoredRow = CircuitRow & { updated_at?: string };

class FakeCircuitDb implements CircuitDb {
  rows = new Map<string, StoredRow>();
  failReads = false;
  failWrites = false;

  from() {
    return {
      select: () => ({
        eq: (column: string, value: string) => ({
          maybeSingle: async () => {
            if (this.failReads) {
              return { data: null, error: { message: "read failed" } };
            }
            if (column !== "room_id") throw new Error(`bad column ${column}`);
            const row = this.rows.get(value);
            return {
              data: row ? { ...row } : null,
              error: null,
            };
          },
        }),
      }),
      upsert: async (values: Record<string, unknown>) => {
        if (this.failWrites) return { error: { message: "write failed" } };
        const roomId = String(values.room_id);
        const existing = this.rows.get(roomId);
        this.rows.set(roomId, {
          room_id: roomId,
          consecutive_failures: Number(
            values.consecutive_failures ?? existing?.consecutive_failures ?? 0,
          ),
          open_until:
            "open_until" in values
              ? ((values.open_until as string | null | undefined) ?? null)
              : (existing?.open_until ?? null),
          updated_at: values.updated_at as string | undefined,
        });
        return { error: null };
      },
    };
  }
}

describe("circuit pure helpers", () => {
  it("uses threshold 3 and a 60 s open window", () => {
    expect(CIRCUIT_FAILURE_THRESHOLD).toBe(3);
    expect(CIRCUIT_OPEN_MS).toBe(60_000);
  });

  it("reads open state relative to now", () => {
    const now = 1_000_000;
    const row: CircuitRow = {
      room_id: "room-1",
      consecutive_failures: 3,
      open_until: new Date(now + 30_000).toISOString(),
    };
    expect(circuitStateFromRow(row, now)).toEqual({
      open: true,
      open_until: row.open_until,
      consecutive_failures: 3,
    });
    expect(circuitStateFromRow(row, now + 31_000).open).toBe(false);
    expect(circuitStateFromRow(null, now)).toEqual(closedCircuit());
  });

  it("opens on the third consecutive failure", () => {
    const now = 500_000;
    const one = nextCircuitAfterFailure(null, now);
    expect(one).toEqual({ consecutive_failures: 1, open_until: null });
    const two = nextCircuitAfterFailure({ room_id: "r", ...one }, now);
    expect(two).toEqual({ consecutive_failures: 2, open_until: null });
    const three = nextCircuitAfterFailure({ room_id: "r", ...two }, now);
    expect(three).toEqual({
      consecutive_failures: 3,
      open_until: new Date(now + CIRCUIT_OPEN_MS).toISOString(),
    });
  });

  it("resets after a success", () => {
    expect(nextCircuitAfterSuccess()).toEqual({
      consecutive_failures: 0,
      open_until: null,
    });
  });
});

describe("circuit DB operations with a fake", () => {
  it("opens after 3 failures, stays open for 60 s, and resets on success", async () => {
    const db = new FakeCircuitDb();
    const now = 2_000_000;

    await recordNexusFailure(db, "room-1", now);
    await recordNexusFailure(db, "room-1", now + 1000);
    let state = await getCircuitState(db, "room-1", now + 2000);
    expect(state.open).toBe(false);
    expect(state.consecutive_failures).toBe(2);

    state = await recordNexusFailure(db, "room-1", now + 2000);
    expect(state.open).toBe(true);
    expect(state.consecutive_failures).toBe(3);
    expect(state.open_until).toBe(new Date(now + 2000 + 60_000).toISOString());

    // Still open just before the window ends, closed after it.
    expect((await getCircuitState(db, "room-1", now + 61_000)).open).toBe(true);
    expect((await getCircuitState(db, "room-1", now + 62_001)).open).toBe(false);

    await recordNexusSuccess(db, "room-1", now + 63_000);
    state = await getCircuitState(db, "room-1", now + 63_000);
    expect(state).toEqual(closedCircuit());
  });

  it("defaults to closed when the table is unavailable", async () => {
    const db = new FakeCircuitDb();
    db.failReads = true;
    expect(await getCircuitState(db, "room-1", 1000)).toEqual(closedCircuit());
    // Writes failing must not throw.
    await expect(recordNexusFailure(db, "room-1", 1000)).resolves.toBeDefined();
    await expect(recordNexusSuccess(db, "room-1", 1000)).resolves.toBeUndefined();
  });
});
