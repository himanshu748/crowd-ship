import { describe, expect, it } from "vitest";
import {
  consumeRateLimit,
  SHIP_RATE_LIMIT,
  SUGGESTION_RATE_LIMIT,
  VOTE_RATE_LIMIT,
  type RateLimitDb,
} from "../lib/ratelimit";

type Row = { allowed: boolean; retry_after: number };

class FakeRateDb implements RateLimitDb {
  buckets = new Map<string, { window: number; count: number }>();
  calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  fail = false;
  nowSeconds = 1_000_000;

  async rpc(fn: string, args: Record<string, unknown>) {
    this.calls.push({ fn, args });
    if (this.fail) return { data: null, error: { message: "rpc failed" } };
    if (fn !== "consume_rate_limit") {
      return { data: null, error: { message: "unknown function" } };
    }
    const scope = String(args.p_scope);
    const subject = String(args.p_subject);
    const limit = Number(args.p_limit);
    const windowSeconds = Number(args.p_window_seconds);
    const windowStart =
      Math.floor(this.nowSeconds / windowSeconds) * windowSeconds;
    const key = `${scope}:${subject}:${windowStart}`;
    const bucket = this.buckets.get(key) ?? { window: windowStart, count: 0 };
    if (bucket.count >= limit) {
      const retryAfter = Math.max(
        1,
        windowStart + windowSeconds - this.nowSeconds,
      );
      return {
        data: [{ allowed: false, retry_after: retryAfter }] as Row[],
        error: null,
      };
    }
    bucket.count += 1;
    this.buckets.set(key, bucket);
    return { data: [{ allowed: true, retry_after: 0 }] as Row[], error: null };
  }
}

describe("consumeRateLimit with a Postgres fake", () => {
  it("allows up to the limit, then denies with a Retry-After in seconds", async () => {
    const db = new FakeRateDb();
    const input = {
      scope: SUGGESTION_RATE_LIMIT.scope,
      subject: "voter-1",
      limit: 3,
      windowSeconds: 300,
    };
    for (let i = 0; i < 3; i++) {
      expect(await consumeRateLimit(db, input)).toEqual({
        ok: true,
        allowed: true,
        retryAfterSeconds: 0,
      });
    }
    const denied = await consumeRateLimit(db, input);
    expect(denied.ok).toBe(true);
    if (denied.ok) {
      expect(denied.allowed).toBe(false);
      expect(denied.retryAfterSeconds).toBeGreaterThan(0);
      expect(denied.retryAfterSeconds).toBeLessThanOrEqual(300);
    }
    // Calls go through the SQL function with the expected arguments.
    expect(db.calls[0]).toEqual({
      fn: "consume_rate_limit",
      args: {
        p_scope: "suggestion",
        p_subject: "voter-1",
        p_limit: 3,
        p_window_seconds: 300,
      },
    });
  });

  it("tracks each voter and room independently", async () => {
    const db = new FakeRateDb();
    const vote = { scope: VOTE_RATE_LIMIT.scope, limit: 1, windowSeconds: 60 };
    const isAllowed = async (subject: string): Promise<boolean | null> => {
      const result = await consumeRateLimit(db, { ...vote, subject });
      return result.ok ? result.allowed : null;
    };
    expect(await isAllowed("voter-a")).toBe(true);
    expect(await isAllowed("voter-a")).toBe(false);
    expect(await isAllowed("voter-b")).toBe(true);
  });

  it("reports errors instead of failing silently", async () => {
    const db = new FakeRateDb();
    db.fail = true;
    expect(
      await consumeRateLimit(db, {
        scope: SHIP_RATE_LIMIT.scope,
        subject: "room-1",
        limit: 5,
        windowSeconds: 60,
      }),
    ).toEqual({ ok: false });
  });

  it("exposes the configured limits", () => {
    expect(SUGGESTION_RATE_LIMIT).toMatchObject({
      scope: "suggestion",
      limit: 3,
      windowSeconds: 300,
    });
    expect(VOTE_RATE_LIMIT).toMatchObject({
      scope: "vote",
      limit: 20,
      windowSeconds: 60,
    });
    expect(SHIP_RATE_LIMIT).toMatchObject({
      scope: "ship",
      limit: 5,
      windowSeconds: 60,
    });
  });
});
