/**
 * Loads the full room state snapshot shared by GET /state and the SSE events
 * route, including stale-ship recovery, presence heartbeat and circuit state.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getCircuitState, type CircuitDb, type CircuitState } from "./circuit";
import { stateEtag } from "./realtime";
import { resetStaleShips, type StaleShipDb } from "./ship-state";
import { shipToLiveSeconds } from "./stage-format";
import { logEvent } from "./log";

const VIEWER_WINDOW_MS = 60_000;

const VoterQuerySchema = z.string().trim().min(1).max(100);

export function parseVoterQuery(raw: string | null | undefined): string | null {
  const parsed = VoterQuerySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export type RoomRow = {
  id: string;
  code: string;
  title: string;
  seed: string;
  auto_ship: boolean;
  live_version: number;
  created_at: string;
};

type VersionFeature =
  | {
      title: string | null;
      created_at?: string | null;
      shipping_at?: string | null;
    }
  | {
      title: string | null;
      created_at?: string | null;
      shipping_at?: string | null;
    }[]
  | null;

type VersionRow = {
  n: number;
  html?: string;
  status: string;
  feature_id: string | null;
  created_at: string;
  promoted_at?: string | null;
  feature?: VersionFeature;
};

type RecentFeatureRow = {
  id: string;
  title: string;
  raw_text: string;
  author: string | null;
  status: string;
  votes: number;
  reason: string | null;
  version_n: number | null;
  created_at: string;
  shipping_at?: string | null;
};

type TurnTimingRow = {
  kind?: string;
  feature_id?: string | null;
  version_n?: number | null;
  created_at?: string | null;
};

function featureField(v: VersionRow): {
  title: string | null;
  created_at: string | null;
  shipping_at: string | null;
} {
  const f = v.feature;
  if (!f) return { title: null, created_at: null, shipping_at: null };
  const row = Array.isArray(f) ? f[0] : f;
  return {
    title: row?.title ?? null,
    created_at: row?.created_at ?? null,
    shipping_at: row?.shipping_at ?? null,
  };
}

export type RoomStatePayload = {
  room: {
    code: string;
    title: string;
    seed: string;
    auto_ship: boolean;
    live_version: number;
    created_at: string;
  };
  live: { n: number; html: string };
  queue: unknown[];
  recent: unknown[];
  versions: Array<{
    n: number;
    status: string;
    feature_id: string | null;
    feature_title: string | null;
    feature_created_at: string | null;
    created_at: string;
    promoted_at: string | null;
    ship_live_seconds: number | null;
  }>;
  turns: unknown[];
  viewers: number;
  nexus_configured: boolean;
  circuit: CircuitState;
};

export type LoadRoomStateResult =
  | {
      ok: true;
      roomId: string;
      state: RoomStatePayload;
      etag: string;
    }
  | { ok: false; status: number; error: string };

export async function loadRoomState(
  db: SupabaseClient,
  code: string,
  options: { voterId?: string | null } = {},
): Promise<LoadRoomStateResult> {
  const { data: roomData, error: roomError } = await db
    .from("rooms")
    .select("id, code, title, seed, auto_ship, live_version, created_at")
    .eq("code", code)
    .maybeSingle();

  if (roomError) {
    logEvent("error", "room_state_load_failed", {
      code,
      error: roomError.message,
    });
    return { ok: false, status: 500, error: "Database error" };
  }
  if (!roomData) {
    return { ok: false, status: 404, error: "Room not found" };
  }
  const room = roomData as RoomRow;

  // Recover from a crashed ship function: a feature left in 'shipping' for
  // more than 3 minutes goes back to 'queued' on the next state load.
  const staleReset = await resetStaleShips(
    db as unknown as StaleShipDb,
    room.id,
  );
  if (!staleReset.ok) {
    logEvent("error", "stale_ship_reset_failed", { room_id: room.id });
  } else if (staleReset.resetIds.length > 0) {
    logEvent("warn", "stale_ship_reset", {
      room_id: room.id,
      reset_ids: staleReset.resetIds,
    });
  }

  // Viewer heartbeat: the viewer page passes ?voter=<voter_id>.
  // Best effort — a missing presence table must never break the room state.
  const voterId = parseVoterQuery(options.voterId);
  if (voterId) {
    try {
      const { error: heartbeatError } = await db.from("presence").upsert(
        {
          room_id: room.id,
          voter_id: voterId,
          seen_at: new Date().toISOString(),
        },
        { onConflict: "room_id,voter_id" },
      );
      if (heartbeatError) {
        logEvent("error", "presence_heartbeat_failed", {
          room_id: room.id,
          error: heartbeatError.message,
        });
      }
    } catch (error) {
      logEvent("error", "presence_heartbeat_failed", {
        room_id: room.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const cutoff = new Date(Date.now() - VIEWER_WINDOW_MS).toISOString();
  const [liveRes, queueRes, recentRes, versionsRes, viewersRes] =
    await Promise.all([
      db
        .from("versions")
        .select("n, html")
        .eq("room_id", room.id)
        .eq("n", room.live_version)
        .maybeSingle(),
      db
        .from("features")
        .select(
          "id, title, raw_text, author, status, votes, reason, version_n, created_at",
        )
        .eq("room_id", room.id)
        .in("status", ["pending", "queued", "shipping"])
        .order("votes", { ascending: false })
        .order("created_at", { ascending: true }),
      db
        .from("features")
        .select(
          "id, title, raw_text, author, status, votes, reason, version_n, created_at, shipping_at",
        )
        .eq("room_id", room.id)
        .in("status", ["shipped", "failed", "rejected"])
        .order("created_at", { ascending: false })
        .limit(10),
      db
        .from("versions")
        .select(
          "n, status, feature_id, created_at, promoted_at, feature:features(title, created_at, shipping_at)",
        )
        .eq("room_id", room.id)
        .order("n", { ascending: false }),
      db
        .from("presence")
        .select("voter_id", { count: "exact", head: true })
        .eq("room_id", room.id)
        .gt("seen_at", cutoff),
    ]);

  for (const res of [liveRes, queueRes, recentRes, versionsRes]) {
    if (res.error) {
      logEvent("error", "room_state_load_failed", {
        room_id: room.id,
        error: res.error.message,
      });
      return { ok: false, status: 500, error: "Database error" };
    }
  }

  // Viewer count is best effort: if presence isn't set up yet, show 0.
  const viewers = viewersRes.error ? 0 : (viewersRes.count ?? 0);

  const live = (liveRes.data as { n: number; html: string } | null) ?? {
    n: room.live_version,
    html: "",
  };

  const rawVersions = (versionsRes.data ?? []) as VersionRow[];

  // Turns for the last 5 ship versions, plus the gate turns of the features
  // that shipped in them so the Nexus Receipt can show the full story.
  const shipVersions = rawVersions.filter((v) => v.n > 0).slice(0, 5);
  const shipVersionNs = shipVersions.map((v) => v.n);
  const shipFeatureIds = shipVersions
    .map((v) => v.feature_id)
    .filter((id): id is string => typeof id === "string");

  let turns: unknown[] = [];
  if (shipVersionNs.length > 0) {
    const filters = [`version_n.in.(${shipVersionNs.join(",")})`];
    if (shipFeatureIds.length > 0) {
      filters.push(`feature_id.in.(${shipFeatureIds.join(",")})`);
    }
    const { data: turnRows, error: turnsError } = await db
      .from("turns")
      .select(
        "id, version_n, feature_id, kind, model, latency_ms, output_tokens, tps, ok, created_at",
      )
      .eq("room_id", room.id)
      .or(filters.join(","))
      .order("created_at", { ascending: true })
      .limit(200);
    if (turnsError) {
      logEvent("error", "room_state_turns_failed", {
        room_id: room.id,
        error: turnsError.message,
      });
      return { ok: false, status: 500, error: "Database error" };
    }
    turns = turnRows ?? [];
  }

  // Earliest plan turn per version and per feature. This is the ship start
  // fallback when the ship request time (features.shipping_at) is missing.
  const firstPlanByVersion = new Map<number, string>();
  const firstPlanByFeature = new Map<string, string>();
  for (const turn of turns as TurnTimingRow[]) {
    if (turn.kind !== "plan" || !turn.created_at) continue;
    const ts = Date.parse(turn.created_at);
    if (!Number.isFinite(ts)) continue;
    if (turn.version_n != null) {
      const prev = firstPlanByVersion.get(turn.version_n);
      if (!prev || Date.parse(prev) > ts) {
        firstPlanByVersion.set(turn.version_n, turn.created_at);
      }
    }
    if (turn.feature_id) {
      const prev = firstPlanByFeature.get(turn.feature_id);
      if (!prev || Date.parse(prev) > ts) {
        firstPlanByFeature.set(turn.feature_id, turn.created_at);
      }
    }
  }

  const versions = rawVersions.map((v) => {
    const f = featureField(v);
    const firstPlanTurnAt =
      firstPlanByVersion.get(v.n) ??
      (v.feature_id ? firstPlanByFeature.get(v.feature_id) ?? null : null);
    return {
      n: v.n,
      status: v.status,
      feature_id: v.feature_id,
      feature_title: f.title,
      feature_created_at: f.created_at,
      created_at: v.created_at,
      promoted_at: v.promoted_at ?? null,
      ship_live_seconds: shipToLiveSeconds({
        shipStartedAt: f.shipping_at,
        firstPlanTurnAt,
        promotedAt: v.promoted_at ?? null,
        versionCreatedAt: v.created_at,
      }),
    };
  });

  const versionByN = new Map(versions.map((v) => [v.n, v]));
  const versionByFeature = new Map(
    versions
      .filter((v) => v.feature_id != null)
      .map((v) => [v.feature_id as string, v]),
  );
  const recent = ((recentRes.data ?? []) as RecentFeatureRow[]).map((f) => {
    const version =
      (f.version_n != null ? versionByN.get(f.version_n) : undefined) ??
      versionByFeature.get(f.id);
    return {
      ...f,
      ship_live_seconds:
        f.status === "shipped" ? (version?.ship_live_seconds ?? null) : null,
    };
  });

  const circuit = await getCircuitState(
    db as unknown as CircuitDb,
    room.id,
    Date.now(),
  );

  const state: RoomStatePayload = {
    room: {
      code: room.code,
      title: room.title,
      seed: room.seed,
      auto_ship: room.auto_ship,
      live_version: room.live_version,
      created_at: room.created_at,
    },
    live,
    queue: queueRes.data ?? [],
    recent,
    versions,
    turns,
    viewers,
    nexus_configured: Boolean(process.env.FIREWORKS_API_KEY),
    circuit,
  };

  return { ok: true, roomId: room.id, state, etag: stateEtag(state) };
}
