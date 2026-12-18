import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { normalizeRoomCode } from "@/lib/roomcode";

export const dynamic = "force-dynamic";

type RoomRow = {
  id: string;
  code: string;
  title: string;
  seed: string;
  auto_ship: boolean;
  live_version: number;
  created_at: string;
};

type VersionRow = {
  n: number;
  html?: string;
  status: string;
  feature_id: string | null;
  created_at: string;
  feature?: { title: string | null } | { title: string | null }[] | null;
};

function featureTitle(v: VersionRow): string | null {
  const f = v.feature;
  if (!f) return null;
  if (Array.isArray(f)) return f[0]?.title ?? null;
  return f.title ?? null;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code: rawCode } = await params;
  const code = normalizeRoomCode(rawCode);
  const db = getDb();

  const { data: roomData, error: roomError } = await db
    .from("rooms")
    .select("id, code, title, seed, auto_ship, live_version, created_at")
    .eq("code", code)
    .maybeSingle();

  if (roomError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if (!roomData) {
    return NextResponse.json({ error: "Room not found" }, { status: 404 });
  }
  const room = roomData as RoomRow;

  const [liveRes, queueRes, recentRes, versionsRes] = await Promise.all([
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
      .select("n, status, feature_id, created_at, feature:features(title)")
      .eq("room_id", room.id)
      .order("n", { ascending: false }),
  ]);

  for (const res of [liveRes, queueRes, recentRes, versionsRes]) {
    if (res.error) {
      return NextResponse.json({ error: "Database error" }, { status: 500 });
    }
  }

  const live = (liveRes.data as { n: number; html: string } | null) ?? {
    n: room.live_version,
    html: "",
  };

  const versions = ((versionsRes.data ?? []) as VersionRow[]).map((v) => ({
    n: v.n,
    status: v.status,
    feature_title: featureTitle(v),
  }));

  // Turns for the last 5 ships (versions with n > 0, newest first).
  const shipVersionNs = versions
    .filter((v) => v.n > 0)
    .slice(0, 5)
    .map((v) => v.n);

  let turns: unknown[] = [];
  if (shipVersionNs.length > 0) {
    const { data: turnRows, error: turnsError } = await db
      .from("turns")
      .select(
        "id, version_n, feature_id, kind, model, latency_ms, output_tokens, tps, ok, created_at",
      )
      .eq("room_id", room.id)
      .in("version_n", shipVersionNs)
      .order("created_at", { ascending: true });
    if (turnsError) {
      return NextResponse.json({ error: "Database error" }, { status: 500 });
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
  });
}
