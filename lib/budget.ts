/**
 * Per-room hourly Nexus output-token budget, backed by the turns table.
 */

export const DEFAULT_ROOM_HOURLY_TOKEN_BUDGET = 200_000;
export const TOKEN_BUDGET_WINDOW_MS = 60 * 60 * 1000;

type DbError = { code?: string | null; message?: string | null } | null;

export type TokenBudgetRow = { output_tokens: number | null };

export interface TokenBudgetDb {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        gte(
          column: string,
          value: string,
        ): Promise<{ data: TokenBudgetRow[] | null; error: DbError }>;
      };
    };
  };
}

export type TokenBudgetResult = {
  allowed: boolean;
  used: number;
  budget: number;
  /** True when the usage query failed and the check failed open. */
  unavailable?: boolean;
};

/** Budget from NEXUS_HOURLY_TOKEN_BUDGET when set to a positive integer. */
export function roomHourlyTokenBudget(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.NEXUS_HOURLY_TOKEN_BUDGET?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_ROOM_HOURLY_TOKEN_BUDGET;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0
    ? value
    : DEFAULT_ROOM_HOURLY_TOKEN_BUDGET;
}

/** Sum output tokens recorded for a room in the last hour. */
export async function getRoomTokensLastHour(
  db: TokenBudgetDb,
  roomId: string,
  nowMs: number = Date.now(),
): Promise<{ ok: true; tokens: number } | { ok: false }> {
  const cutoff = new Date(nowMs - TOKEN_BUDGET_WINDOW_MS).toISOString();
  try {
    const { data, error } = await db
      .from("turns")
      .select("output_tokens")
      .eq("room_id", roomId)
      .gte("created_at", cutoff);
    if (error) return { ok: false };
    const tokens = (data ?? []).reduce(
      (sum, row) =>
        sum +
        (typeof row.output_tokens === "number" &&
        Number.isFinite(row.output_tokens)
          ? row.output_tokens
          : 0),
      0,
    );
    return { ok: true, tokens };
  } catch {
    return { ok: false };
  }
}

/**
 * Check whether a room still has hourly token budget left. Fails open when the
 * usage query itself fails so a telemetry hiccup does not stop the demo.
 */
export async function checkRoomTokenBudget(
  db: TokenBudgetDb,
  roomId: string,
  nowMs: number = Date.now(),
  budget: number = roomHourlyTokenBudget(),
): Promise<TokenBudgetResult> {
  const usage = await getRoomTokensLastHour(db, roomId, nowMs);
  if (!usage.ok) {
    return { allowed: true, used: 0, budget, unavailable: true };
  }
  return {
    allowed: usage.tokens < budget,
    used: usage.tokens,
    budget,
  };
}
