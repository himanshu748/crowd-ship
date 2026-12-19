/**
 * Postgres-backed rate limits via the consume_rate_limit SQL function.
 * No in-memory counters: limits hold across serverless instances.
 */

type DbError = { code?: string | null; message?: string | null } | null;

export interface RateLimitDb {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): Promise<{ data: unknown; error: DbError }>;
}

export type RateLimitRule = {
  scope: string;
  limit: number;
  windowSeconds: number;
  message: string;
};

export const SUGGESTION_RATE_LIMIT: RateLimitRule = {
  scope: "suggestion",
  limit: 3,
  windowSeconds: 5 * 60,
  message: "That's 3 ideas in 5 minutes — give the crowd a chance!",
};

export const VOTE_RATE_LIMIT: RateLimitRule = {
  scope: "vote",
  limit: 20,
  windowSeconds: 60,
  message: "Too many votes — slow down a moment.",
};

export const SHIP_RATE_LIMIT: RateLimitRule = {
  scope: "ship",
  limit: 5,
  windowSeconds: 60,
  message: "Too many ships — wait a moment before shipping again.",
};

export type RateLimitResult =
  | { ok: true; allowed: boolean; retryAfterSeconds: number }
  | { ok: false };

function parseRow(data: unknown): { allowed: boolean; retryAfter: number } | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  const r = row as { allowed?: unknown; retry_after?: unknown };
  if (typeof r.allowed !== "boolean") return null;
  const retry =
    typeof r.retry_after === "number"
      ? r.retry_after
      : Number(r.retry_after ?? 0);
  return {
    allowed: r.allowed,
    retryAfter: Number.isFinite(retry) ? Math.max(0, Math.ceil(retry)) : 1,
  };
}

/** Consume one unit of a fixed-window rate limit in Postgres. */
export async function consumeRateLimit(
  db: RateLimitDb,
  input: {
    scope: string;
    subject: string;
    limit: number;
    windowSeconds: number;
  },
): Promise<RateLimitResult> {
  try {
    const { data, error } = await db.rpc("consume_rate_limit", {
      p_scope: input.scope,
      p_subject: input.subject,
      p_limit: input.limit,
      p_window_seconds: input.windowSeconds,
    });
    if (error) return { ok: false };
    const parsed = parseRow(data);
    if (!parsed) return { ok: false };
    return {
      ok: true,
      allowed: parsed.allowed,
      retryAfterSeconds: parsed.allowed ? 0 : Math.max(1, parsed.retryAfter),
    };
  } catch {
    return { ok: false };
  }
}
