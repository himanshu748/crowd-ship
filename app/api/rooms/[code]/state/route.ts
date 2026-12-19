import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, withApiErrors } from "@/lib/api";
import { getDb } from "@/lib/db";
import {
  resetStaleShips,
  type StaleShipDb,
} from "@/lib/ship-state";
import { parseRoomCode } from "@/lib/validation";

export const dynamic = "force-dynamic";

const VIEWER_WINDOW_MS = 60_000;

const VoterQuerySchema = z.string().trim().min(1).max(100);

type RoomRow = {
  id: string;
  code: string;
  title: string;
  seed: string;
  auto_ship: boolean;
  live_version: number;
  created_at: string;
};

type VersionFeature = {
  title: string | null;
  created_at?: string | null;
} | {
  title: string | null;
  created_at?: string | null;
}[] | null;

type VersionRow = {
  n: number;
  html?: string;
  status: string;
  feature_id: string | null;
  created_at: string;
  feature?: VersionFeature;
};

function featureField(v: VersionRow): {
  title: string | null;
  created_at: string | null;
} {
  const f = v.feature;
  if (!f) return { title: null, created_at: null };
  const row = Array.isArray(f) ? f[0] : f;
  return {
    title: row?.title ?? null,
    created_at: row?.created_at ?? null,
  };
}

export const GET = withApiErrors(
  async (
    request: Request,
    { params }: { params: Promise<{ code: string }> },
  ) => {
    const { code: rawCode } = await params;
    const code = parseRoomCode(rawCode);
    if (!code) return jsonError("Invalid room code", 400);
    const db = getDb();

    const { data: roomData, error: roomError } = await db
      .from("rooms")
      .select("id, code, title, seed, auto_ship, live_version, created_at")
      .eq("code", code)
      .maybeSingle();

    if (roomError) {
      console.error("Could not load room state:", roomError.message);
      return jsonError("Database error", 500);
    }
    if (!roomData) {
      return jsonError("Room not found", 404);
    }
    const room = roomData as RoomRow;

    // Recover from a crashed ship function: a feature left in 'shipping' for
    // more than 3 minutes goes back to 'queued' on the next state poll.
    const staleReset = await resetStaleShips(
      db as unknown as StaleShipDb,
      room.id,
    );
    if (!staleReset.ok) {
      console.error("Could not reset stale shipping features");
    } else if (staleReset.resetIds.length > 0) {
      console.warn("Reset stale shipping features:", staleReset.resetIds.join(","));
    }

    // Viewer heartbeat: the viewer page passes ?voter=<voter_id> on every poll.
    // Best effort — a missing presence table must never break the room state.
    const voterParam = new URL(request.url).searchParams.get("voter");
    const voterParsed = VoterQuerySchema.safeParse(voterParam);
    const voterId = voterParsed.success ? voterParsed.data : null;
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
          console.error("Presence heartbeat failed:", heartbeatError.message);
        }
      } catch (error) {
        console.error("Presence heartbeat failed:", error);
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
            "id, title, raw_text, author, status, votes, reason, version_n, created_at",
          )
          .eq("room_id", room.id)
          .in("status", ["shipped", "failed", "rejected"])
          .order("created_at", { ascending: false })
          .limit(10),
        db
          .from("versions")
          .select(
            "n, status, feature_id, created_at, feature:features(title, created_at)",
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
        console.error("Could not load room state:", res.error.message);
        return jsonError("Database error", 500);
      }
    }

    // Viewer count is best effort: if presence isn't set up yet, show 0.
    const viewers = viewersRes.error ? 0 : (viewersRes.count ?? 0);

    const live = (liveRes.data as { n: number; html: string } | null) ?? {
      n: room.live_version,
      html: "",
    };

    const versions = ((versionsRes.data ?? []) as VersionRow[]).map((v) => {
      const f = featureField(v);
      return {
        n: v.n,
        status: v.status,
        feature_id: v.feature_id,
        feature_title: f.title,
        feature_created_at: f.created_at,
        created_at: v.created_at,
      };
    });

    // Turns for the last 5 ship versions, plus the gate turns of the features
    // that shipped in them so the Nexus Receipt can show the full story.
    const shipVersions = versions.filter((v) => v.n > 0).slice(0, 5);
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
        console.error("Could not load turns:", turnsError.message);
        return jsonError("Database error", 500);
      }
      turns = turnRows ?? [];
    }

    return NextResponse.json({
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
      recent: recentRes.data ?? [],
      versions,
      turns,
      viewers,
      nexus_configured: Boolean(process.env.FIREWORKS_API_KEY),
    });
  },
);
