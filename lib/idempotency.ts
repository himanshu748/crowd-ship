/**
 * Idempotency-Key support backed by Postgres (idempotency_keys).
 *
 * A key is scoped per route + room (e.g. "features:ABCDE", "ship:ABCDE").
 * Repeated requests with the same key within 10 minutes replay the first
 * result (or return 409 while the first request is still in progress).
 */

export const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;
export const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

type DbError = { code?: string | null; message?: string | null } | null;

export type IdempotencyRecord = {
  scope: string;
  idem_key: string;
  status: "pending" | "done";
  response_status: number | null;
  response_body: unknown;
  created_at: string;
};

export interface IdempotencyDb {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        eq(column: string, value: string): {
          maybeSingle(): Promise<{
            data: IdempotencyRecord | null;
            error: DbError;
          }>;
        };
      };
    };
    insert(values: Record<string, unknown>): Promise<{ error: DbError }>;
    update(values: Record<string, unknown>): {
      eq(column: string, value: string): {
        eq(column: string, value: string): Promise<{ error: DbError }>;
      };
    };
    delete(): {
      eq(column: string, value: string): {
        eq(column: string, value: string): Promise<{ error: DbError }>;
      };
    };
  };
}

/** Normalize an Idempotency-Key header. Returns null when absent/invalid. */
export function normalizeIdempotencyKey(
  raw: string | null | undefined,
): string | null {
  if (raw == null) return null;
  const key = raw.trim();
  if (!key || key.length > MAX_IDEMPOTENCY_KEY_LENGTH) return null;
  if (/[\u0000-\u001F\u007F]/.test(key)) return null;
  return key;
}

export type IdempotencyClaim =
  | { state: "claimed" }
  | { state: "replay"; status: number; body: unknown }
  | { state: "pending" }
  | { state: "error" };

async function findRecord(
  db: IdempotencyDb,
  scope: string,
  key: string,
): Promise<{ ok: true; record: IdempotencyRecord | null } | { ok: false }> {
  try {
    const { data, error } = await db
      .from("idempotency_keys")
      .select(
        "scope, idem_key, status, response_status, response_body, created_at",
      )
      .eq("scope", scope)
      .eq("idem_key", key)
      .maybeSingle();
    if (error) return { ok: false };
    return { ok: true, record: (data as IdempotencyRecord | null) ?? null };
  } catch {
    return { ok: false };
  }
}

function replayFrom(record: IdempotencyRecord): IdempotencyClaim {
  return {
    state: "replay",
    status:
      typeof record.response_status === "number" ? record.response_status : 200,
    body: record.response_body,
  };
}

/**
 * Claim an idempotency key for processing, replay a completed result, or
 * report that the same key is still in flight.
 */
export async function claimIdempotency(
  db: IdempotencyDb,
  scope: string,
  key: string,
  nowMs: number = Date.now(),
): Promise<IdempotencyClaim> {
  const existing = await findRecord(db, scope, key);
  if (!existing.ok) return { state: "error" };

  if (existing.record) {
    const created = Date.parse(existing.record.created_at);
    const expired =
      !Number.isFinite(created) || nowMs - created >= IDEMPOTENCY_TTL_MS;
    if (!expired) {
      if (existing.record.status === "done") return replayFrom(existing.record);
      return { state: "pending" };
    }
    // Expired: reuse the row for the new request.
    const { error } = await db
      .from("idempotency_keys")
      .update({
        status: "pending",
        response_status: null,
        response_body: null,
        created_at: new Date(nowMs).toISOString(),
      })
      .eq("scope", scope)
      .eq("idem_key", key);
    return error ? { state: "error" } : { state: "claimed" };
  }

  const { error } = await db.from("idempotency_keys").insert({
    scope,
    idem_key: key,
    status: "pending",
    response_status: null,
    response_body: null,
    created_at: new Date(nowMs).toISOString(),
  });
  if (error) {
    if (error.code === "23505") {
      const raced = await findRecord(db, scope, key);
      if (!raced.ok) return { state: "error" };
      if (raced.record?.status === "done") return replayFrom(raced.record);
      return { state: "pending" };
    }
    return { state: "error" };
  }
  return { state: "claimed" };
}

/** Store the first result for a claimed key. */
export async function completeIdempotency(
  db: IdempotencyDb,
  scope: string,
  key: string,
  responseStatus: number,
  responseBody: unknown,
): Promise<boolean> {
  try {
    const { error } = await db
      .from("idempotency_keys")
      .update({
        status: "done",
        response_status: responseStatus,
        response_body: responseBody,
      })
      .eq("scope", scope)
      .eq("idem_key", key);
    return !error;
  } catch {
    return false;
  }
}

/** Drop a pending claim (used when processing failed before a result). */
export async function releaseIdempotency(
  db: IdempotencyDb,
  scope: string,
  key: string,
): Promise<void> {
  try {
    await db
      .from("idempotency_keys")
      .delete()
      .eq("scope", scope)
      .eq("idem_key", key);
  } catch {
    // Best effort.
  }
}
