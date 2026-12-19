import { describe, expect, it } from "vitest";
import {
  claimIdempotency,
  completeIdempotency,
  IDEMPOTENCY_TTL_MS,
  normalizeIdempotencyKey,
  releaseIdempotency,
  type IdempotencyDb,
  type IdempotencyRecord,
} from "../lib/idempotency";

class FakeIdempotencyDb implements IdempotencyDb {
  rows = new Map<string, IdempotencyRecord>();
  fail = false;

  private key(scope: string, key: string): string {
    return `${scope}\u0000${key}`;
  }

  from() {
    return {
      select: () => ({
        eq: (scopeColumn: string, scopeValue: string) => ({
          eq: (keyColumn: string, keyValue: string) => ({
            maybeSingle: async () => {
              if (this.fail) {
                return { data: null, error: { message: "db down" } };
              }
              if (scopeColumn !== "scope" || keyColumn !== "idem_key") {
                throw new Error("unexpected columns");
              }
              const row = this.rows.get(this.key(scopeValue, keyValue));
              return {
                data: row ? { ...row } : null,
                error: null,
              };
            },
          }),
        }),
      }),
      insert: async (values: Record<string, unknown>) => {
        if (this.fail) return { error: { message: "db down" } };
        const scope = String(values.scope);
        const key = String(values.idem_key);
        if (this.rows.has(this.key(scope, key))) {
          return { error: { code: "23505", message: "duplicate key" } };
        }
        this.rows.set(this.key(scope, key), {
          scope,
          idem_key: key,
          status: values.status as "pending" | "done",
          response_status: (values.response_status as number | null) ?? null,
          response_body: values.response_body ?? null,
          created_at: String(values.created_at),
        });
        return { error: null };
      },
      update: (values: Record<string, unknown>) => ({
        eq: (scopeColumn: string, scopeValue: string) => ({
          eq: async (keyColumn: string, keyValue: string) => {
            if (this.fail) return { error: { message: "db down" } };
            if (scopeColumn !== "scope" || keyColumn !== "idem_key") {
              throw new Error("unexpected columns");
            }
            const k = this.key(scopeValue, keyValue);
            const row = this.rows.get(k);
            if (!row) return { error: null };
            this.rows.set(k, {
              ...row,
              status: (values.status as "pending" | "done") ?? row.status,
              response_status:
                values.response_status !== undefined
                  ? (values.response_status as number | null)
                  : row.response_status,
              response_body:
                values.response_body !== undefined
                  ? values.response_body
                  : row.response_body,
              created_at:
                values.created_at !== undefined
                  ? String(values.created_at)
                  : row.created_at,
            });
            return { error: null };
          },
        }),
      }),
      delete: () => ({
        eq: (scopeColumn: string, scopeValue: string) => ({
          eq: async (keyColumn: string, keyValue: string) => {
            if (this.fail) return { error: { message: "db down" } };
            if (scopeColumn !== "scope" || keyColumn !== "idem_key") {
              throw new Error("unexpected columns");
            }
            this.rows.delete(this.key(scopeValue, keyValue));
            return { error: null };
          },
        }),
      }),
    };
  }
}

describe("normalizeIdempotencyKey", () => {
  it("trims valid keys and rejects empty, oversized or control-char keys", () => {
    expect(normalizeIdempotencyKey("  key-1  ")).toBe("key-1");
    expect(normalizeIdempotencyKey(null)).toBeNull();
    expect(normalizeIdempotencyKey("   ")).toBeNull();
    expect(normalizeIdempotencyKey("a".repeat(201))).toBeNull();
    expect(normalizeIdempotencyKey("bad\u0000key")).toBeNull();
  });
});

describe("idempotency lifecycle with a fake", () => {
  it("replays the first result for a repeated key within 10 minutes", async () => {
    const db = new FakeIdempotencyDb();
    const now = 1_000_000;
    expect(
      await claimIdempotency(db, "features:ABCDE", "k1", now),
    ).toEqual({ state: "claimed" });

    expect(
      await completeIdempotency(db, "features:ABCDE", "k1", 201, {
        feature: { id: "f1", status: "queued" },
      }),
    ).toBe(true);

    const replay = await claimIdempotency(
      db,
      "features:ABCDE",
      "k1",
      now + IDEMPOTENCY_TTL_MS - 1,
    );
    expect(replay).toEqual({
      state: "replay",
      status: 201,
      body: { feature: { id: "f1", status: "queued" } },
    });
  });

  it("reports pending while the first request is still in flight", async () => {
    const db = new FakeIdempotencyDb();
    await claimIdempotency(db, "ship:ABCDE", "ship-1", 1000);
    expect(await claimIdempotency(db, "ship:ABCDE", "ship-1", 1500)).toEqual({
      state: "pending",
    });
  });

  it("scopes keys per room/route", async () => {
    const db = new FakeIdempotencyDb();
    await claimIdempotency(db, "features:ABCDE", "k1", 1000);
    await completeIdempotency(db, "features:ABCDE", "k1", 201, { a: 1 });
    expect(
      await claimIdempotency(db, "features:KZMNP", "k1", 1500),
    ).toEqual({ state: "claimed" });
    expect(await claimIdempotency(db, "ship:ABCDE", "k1", 1500)).toEqual({
      state: "claimed",
    });
  });

  it("reclaims an expired key after 10 minutes", async () => {
    const db = new FakeIdempotencyDb();
    const now = 2_000_000;
    await claimIdempotency(db, "features:ABCDE", "k1", now);
    await completeIdempotency(db, "features:ABCDE", "k1", 201, { first: true });
    expect(
      await claimIdempotency(
        db,
        "features:ABCDE",
        "k1",
        now + IDEMPOTENCY_TTL_MS,
      ),
    ).toEqual({ state: "claimed" });
    // The old result is cleared while the new request runs.
    expect(
      await claimIdempotency(db, "features:ABCDE", "k1", now + IDEMPOTENCY_TTL_MS),
    ).toEqual({ state: "pending" });
  });

  it("releases a failed claim so the key can be retried", async () => {
    const db = new FakeIdempotencyDb();
    await claimIdempotency(db, "features:ABCDE", "k1", 1000);
    await releaseIdempotency(db, "features:ABCDE", "k1");
    expect(await claimIdempotency(db, "features:ABCDE", "k1", 2000)).toEqual({
      state: "claimed",
    });
  });

  it("returns error when the database fails", async () => {
    const db = new FakeIdempotencyDb();
    db.fail = true;
    expect(await claimIdempotency(db, "features:ABCDE", "k1", 1000)).toEqual({
      state: "error",
    });
  });
});
