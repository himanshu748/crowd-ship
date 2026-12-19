/**
 * Per-room Nexus circuit breaker, backed by Postgres (room_circuits).
 *
 * After CIRCUIT_FAILURE_THRESHOLD consecutive failed Nexus calls for a room,
 * the circuit opens and pauses auto-ship for CIRCUIT_OPEN_MS (60 s). The stage
 * reads the open state from room state and shows it. A successful call resets
 * the failure count and closes the circuit.
 */

export const CIRCUIT_FAILURE_THRESHOLD = 3;
export const CIRCUIT_OPEN_MS = 60_000;

type DbError = { code?: string | null; message?: string | null } | null;

export type CircuitRow = {
  room_id: string;
  consecutive_failures: number;
  open_until: string | null;
};

export type CircuitState = {
  open: boolean;
  open_until: string | null;
  consecutive_failures: number;
};

export interface CircuitDb {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        maybeSingle(): Promise<{ data: CircuitRow | null; error: DbError }>;
      };
    };
    upsert(
      values: Record<string, unknown>,
      options?: { onConflict?: string },
    ): Promise<{ error: DbError }>;
  };
}

export function closedCircuit(): CircuitState {
  return { open: false, open_until: null, consecutive_failures: 0 };
}

/** Interpret a stored circuit row at a point in time. */
export function circuitStateFromRow(
  row: CircuitRow | null | undefined,
  nowMs: number = Date.now(),
): CircuitState {
  if (!row) return closedCircuit();
  const openUntilMs = row.open_until ? Date.parse(row.open_until) : NaN;
  const hasOpenUntil = Number.isFinite(openUntilMs);
  return {
    open: hasOpenUntil && openUntilMs > nowMs,
    open_until: hasOpenUntil ? new Date(openUntilMs).toISOString() : null,
    consecutive_failures: row.consecutive_failures ?? 0,
  };
}

/** Compute the next circuit values after a failed Nexus call. */
export function nextCircuitAfterFailure(
  row: CircuitRow | null | undefined,
  nowMs: number = Date.now(),
): { consecutive_failures: number; open_until: string | null } {
  const failures = (row?.consecutive_failures ?? 0) + 1;
  if (failures >= CIRCUIT_FAILURE_THRESHOLD) {
    return {
      consecutive_failures: failures,
      open_until: new Date(nowMs + CIRCUIT_OPEN_MS).toISOString(),
    };
  }
  return {
    consecutive_failures: failures,
    open_until: row?.open_until ?? null,
  };
}

/** Next circuit values after a successful Nexus call. */
export function nextCircuitAfterSuccess(): {
  consecutive_failures: number;
  open_until: null;
} {
  return { consecutive_failures: 0, open_until: null };
}

async function readCircuitRow(
  db: CircuitDb,
  roomId: string,
): Promise<{ ok: true; row: CircuitRow | null } | { ok: false }> {
  try {
    const { data, error } = await db
      .from("room_circuits")
      .select("room_id, consecutive_failures, open_until")
      .eq("room_id", roomId)
      .maybeSingle();
    if (error) return { ok: false };
    return { ok: true, row: (data as CircuitRow | null) ?? null };
  } catch {
    return { ok: false };
  }
}

/** Read the circuit state for a room. Best effort: defaults to closed. */
export async function getCircuitState(
  db: CircuitDb,
  roomId: string,
  nowMs: number = Date.now(),
): Promise<CircuitState> {
  const result = await readCircuitRow(db, roomId);
  if (!result.ok) return closedCircuit();
  return circuitStateFromRow(result.row, nowMs);
}

/** Record a successful Nexus call for the room. Never throws. */
export async function recordNexusSuccess(
  db: CircuitDb,
  roomId: string,
  nowMs: number = Date.now(),
): Promise<void> {
  try {
    await db.from("room_circuits").upsert(
      {
        room_id: roomId,
        ...nextCircuitAfterSuccess(),
        updated_at: new Date(nowMs).toISOString(),
      },
      { onConflict: "room_id" },
    );
  } catch {
    // Circuit bookkeeping must never break a model call.
  }
}

/** Record a failed Nexus call and open the circuit at the threshold. */
export async function recordNexusFailure(
  db: CircuitDb,
  roomId: string,
  nowMs: number = Date.now(),
): Promise<CircuitState> {
  const result = await readCircuitRow(db, roomId);
  const row = result.ok ? result.row : null;
  const next = nextCircuitAfterFailure(row, nowMs);
  try {
    await db.from("room_circuits").upsert(
      {
        room_id: roomId,
        consecutive_failures: next.consecutive_failures,
        open_until: next.open_until,
        updated_at: new Date(nowMs).toISOString(),
      },
      { onConflict: "room_id" },
    );
  } catch {
    // Best effort.
  }
  return circuitStateFromRow(
    { room_id: roomId, ...next },
    nowMs,
  );
}
