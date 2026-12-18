import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requireHost } from "@/lib/host-auth";
import { normalizeRoomCode } from "@/lib/roomcode";

export const dynamic = "force-dynamic";

type VersionRow = {
  id: string;
  n: number;
  status: string;
  feature_id: string | null;
};

/** Host-only: candidate -> live, previous live -> retired, feature -> shipped. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ code: string; n: string }> },
) {
  const { code: rawCode, n: rawN } = await params;
  const code = normalizeRoomCode(rawCode);

  const auth = await requireHost(request, code);
  if (auth.error) return auth.error;
  const room = auth.room;

  const n = Number(rawN);
  if (!Number.isInteger(n) || n < 0) {
    return NextResponse.json({ error: "Invalid version number" }, { status: 400 });
  }

  const db = getDb();
  const { data: versionData, error: versionError } = await db
    .from("versions")
    .select("id, n, status, feature_id")
    .eq("room_id", room.id)
    .eq("n", n)
    .maybeSingle();
  if (versionError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  if (!versionData) {
    return NextResponse.json({ error: "Version not found" }, { status: 404 });
  }
  const version = versionData as VersionRow;
  if (version.status !== "candidate") {
    return NextResponse.json(
      { error: `Version v${n} is ${version.status}, not a candidate` },
      { status: 409 },
    );
  }

  // Retire the currently live version (and any other live row).
  const { error: retireError } = await db
    .from("versions")
    .update({ status: "retired" })
    .eq("room_id", room.id)
    .eq("status", "live");
  if (retireError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  const { error: liveError } = await db
    .from("versions")
    .update({ status: "live" })
    .eq("id", version.id);
  if (liveError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  const { error: roomError } = await db
    .from("rooms")
    .update({ live_version: n })
    .eq("id", room.id);
  if (roomError) {
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }

  if (version.feature_id) {
    const { error: featureError } = await db
      .from("features")
      .update({ status: "shipped", version_n: n, reason: null })
      .eq("id", version.feature_id)
      .eq("room_id", room.id);
    if (featureError) {
      return NextResponse.json({ error: "Database error" }, { status: 500 });
    }
  }

  return NextResponse.json({
    ok: true,
    live_version: n,
    feature_id: version.feature_id,
  });
}
