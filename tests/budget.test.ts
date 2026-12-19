import { describe, expect, it } from "vitest";
import {
  checkRoomTokenBudget,
  DEFAULT_ROOM_HOURLY_TOKEN_BUDGET,
  getRoomTokensLastHour,
  roomHourlyTokenBudget,
  TOKEN_BUDGET_WINDOW_MS,
  type TokenBudgetDb,
  type TokenBudgetRow,
} from "../lib/budget";

function fakeDb(
  rows: Array<TokenBudgetRow & { room_id?: string; created_at?: string }>,
  options: { fail?: boolean } = {},
) {
  const captured: {
    room_id?: string;
    cutoff?: string;
    column?: string;
  } = {};
  const db: TokenBudgetDb = {
    from() {
      return {
        select() {
          return {
            eq(column, value) {
              captured.column = column;
              captured.room_id = value;
              return {
                async gte(_column, cutoff) {
                  captured.cutoff = cutoff;
                  if (options.fail) {
                    return { data: null, error: { message: "db down" } };
                  }
                  const filtered = rows.filter(
                    (row) =>
                      (row.room_id === undefined || row.room_id === value) &&
                      (row.created_at === undefined || row.created_at >= cutoff),
                  );
                  return { data: filtered, error: null };
                },
              };
            },
          };
        },
      };
    },
  };
  return { db, captured: () => captured };
}

describe("roomHourlyTokenBudget", () => {
  it("defaults to 200k and honours a positive integer env override", () => {
    expect(DEFAULT_ROOM_HOURLY_TOKEN_BUDGET).toBe(200_000);
    expect(roomHourlyTokenBudget({})).toBe(200_000);
    expect(roomHourlyTokenBudget({ NEXUS_HOURLY_TOKEN_BUDGET: "5000" })).toBe(
      5000,
    );
    expect(roomHourlyTokenBudget({ NEXUS_HOURLY_TOKEN_BUDGET: "0" })).toBe(
      200_000,
    );
    expect(roomHourlyTokenBudget({ NEXUS_HOURLY_TOKEN_BUDGET: "abc" })).toBe(
      200_000,
    );
  });
});

describe("room token budget", () => {
  it("sums only turns in the last hour for the room", async () => {
    const now = 10_000_000;
    const { db, captured } = fakeDb([
      { room_id: "room-1", output_tokens: 100 },
      { room_id: "room-1", output_tokens: 50 },
      { room_id: "room-1", output_tokens: null },
    ]);
    const result = await getRoomTokensLastHour(db, "room-1", now);
    expect(result).toEqual({ ok: true, tokens: 150 });
    expect(captured().room_id).toBe("room-1");
    expect(captured().cutoff).toBe(
      new Date(now - TOKEN_BUDGET_WINDOW_MS).toISOString(),
    );
  });

  it("allows calls under budget and blocks calls at or over budget", async () => {
    const now = 10_000_000;
    const under = fakeDb([{ output_tokens: 99 }]);
    expect(await checkRoomTokenBudget(under.db, "room-1", now, 100)).toEqual({
      allowed: true,
      used: 99,
      budget: 100,
    });

    const at = fakeDb([{ output_tokens: 100 }]);
    expect(await checkRoomTokenBudget(at.db, "room-1", now, 100)).toEqual({
      allowed: false,
      used: 100,
      budget: 100,
    });

    const over = fakeDb([{ output_tokens: 500 }]);
    expect((await checkRoomTokenBudget(over.db, "room-1", now, 100)).allowed).toBe(
      false,
    );
  });

  it("fails open when the usage query fails", async () => {
    const { db } = fakeDb([], { fail: true });
    const result = await checkRoomTokenBudget(db, "room-1", 1000, 100);
    expect(result.allowed).toBe(true);
    expect(result.unavailable).toBe(true);
  });
});
